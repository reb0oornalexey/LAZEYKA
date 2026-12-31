"""LAZEYKA: запуск Flowseal tg-ws-proxy в консольном режиме (без трея и окон).

python.exe -u lazeyka_tgws.py <каталог, где лежит пакет proxy> [аргументы tg-ws-proxy...]
"""
import os
import runpy
import sys

app_dir = os.path.abspath(sys.argv[1])
sys.path.insert(0, app_dir)
sys.argv = ["tg-ws-proxy"] + sys.argv[2:]
# Flowseal 1.12.0 closes the socket in finally, but Windows can report
# WSAEINVAL on shutdown of a disconnected TLS socket. Never swallow a
# protocol exception or a close error. Newer versions retain their own guard.
def guard_shutdown(close):
    def guarded(transport, exc):
        try:
            return close(transport, exc)
        except OSError as error:
            import linecache
            frame = error.__traceback__
            while frame.tb_next and frame.tb_frame.f_code is not close.__code__:
                frame = frame.tb_next
            if (getattr(error, 'winerror', None) != 10022 or
                    frame.tb_frame.f_code is not close.__code__ or
                    'sock.shutdown(' not in linecache.getline(close.__code__.co_filename, frame.tb_lineno) or
                    transport._sock is not None):
                raise
    return guarded


if sys.platform == 'win32':
    import proxy
    if getattr(proxy, '__version__', '') == '1.12.0':
        from proxy import event_loop
        if hasattr(event_loop, '_close_proactor_socket'):
            event_loop._close_proactor_socket = guard_shutdown(event_loop._close_proactor_socket)

runpy.run_module("proxy.tg_ws_proxy", run_name="__main__", alter_sys=True)
