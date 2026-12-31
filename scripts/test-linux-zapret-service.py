"""Exercise the packaged controller without touching the host network, init or /run."""
import fcntl
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('zapret_service', sys.argv.pop(1))
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)


class ServiceTests(unittest.TestCase):
    def test_systemd_uses_only_packaged_unit(self):
        with patch.object(service, 'systemd', return_value=True), patch.object(os, 'execv', side_effect=OSError) as execute:
            with self.assertRaises(OSError):
                service.main('show')
            execute.assert_called_once_with('/usr/bin/systemctl',
                ['systemctl', 'show', 'lazeyka-zapret.service', '-p', 'ActiveState', '-p', 'MainPID'])
            self.assertEqual(service.main('arbitrary'), 2)

    def test_status_requires_live_owner(self):
        with tempfile.TemporaryDirectory() as tmp:
            lock, pid = Path(tmp) / 'lock', Path(tmp) / 'pid'
            with patch.object(service, 'LOCK', lock), patch.object(service, 'PID', pid):
                self.assertEqual(service.status(), ('inactive', 0))
                with lock.open('w') as owner:
                    fcntl.flock(owner, fcntl.LOCK_EX)
                    self.assertEqual(service.status(), ('activating', 0))
                    pid.write_text('123')
                    self.assertEqual(service.status(), ('active', 123))
                self.assertEqual(service.status(), ('inactive', 0))

    def test_no_systemd(self):
        with patch.object(service, 'systemd', return_value=False), patch.object(os, 'execv') as execute, \
                patch.object(service, 'start') as start, patch.object(service, 'stop') as stop:
            with patch.object(os, 'geteuid', return_value=1000):
                for action in ['start', 'stop', 'restart', 'supervise']:
                    self.assertEqual(service.main(action), 1)
                start.assert_not_called()
                stop.assert_not_called()
            with patch.object(os, 'geteuid', return_value=0):
                service.main('restart')
                start.assert_called_once()
                stop.assert_called_once()
            execute.assert_not_called()


if __name__ == '__main__':
    unittest.main()
