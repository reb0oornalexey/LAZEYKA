import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// FPM's --deb-systemd inserts unconditional systemctl calls even on SysVinit.
// Retain electron-builder's desktop, sandbox and AppArmor setup unchanged.
export async function prepareDebHooks(output) {
  const require = createRequire(import.meta.url)
  for (const hook of ['after-install', 'after-remove']) {
    const name = hook + '.tpl'
    const file = require.resolve('app-builder-lib/templates/linux/' + name)
    const original = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')
    const restart = hook === 'after-install'
      ? '  systemctl try-restart lazeyka-zapret.service lazeyka-dns.service || true\n'
      : ''
    const guarded = '\nif [ -d /run/systemd/system ]; then\n' +
      '  systemctl daemon-reload || true\n' + restart + 'fi\n'
    await writeFile(path.join(output, name), original + guarded)
  }
}
