# AttendSure Backend - Windows-Safe Rotating File Log Handler
# File: D:\AttendSure\backend\common\logging_handlers.py

from logging.handlers import RotatingFileHandler


class SafeRotatingFileHandler(RotatingFileHandler):
    """
    RotatingFileHandler hardened for Windows multi-process environments
    (such as Django's dev reloader or concurrent readers inspecting logs).

    Defaults `delay=True` so idle watcher processes do not hold open handles,
    and gracefully falls back to appending if a concurrent reader briefly
    blocks rollover with WinError 32 (PermissionError).
    """

    def __init__(
        self,
        filename,
        mode="a",
        maxBytes=0,
        backupCount=0,
        encoding=None,
        delay=True,
        errors=None,
    ):
        super().__init__(
            filename,
            mode=mode,
            maxBytes=maxBytes,
            backupCount=backupCount,
            encoding=encoding,
            delay=delay,
            errors=errors,
        )

    def doRollover(self):
        try:
            super().doRollover()
        except PermissionError:
            if self.stream is None or self.stream.closed:
                self.mode = "a"
                self.stream = self._open()
