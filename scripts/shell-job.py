"""Own a Windows job for commands run by one live Pi session."""
import ctypes as c
import sys
from ctypes.wintypes import DWORD, HANDLE, BOOL

kernel = c.WinDLL("kernel32", use_last_error=True)


def api(name, result, *args):
    fn = getattr(kernel, name)
    fn.argtypes, fn.restype = args, result
    return fn


create = api("CreateJobObjectW", HANDLE, HANDLE, HANDLE)
assign = api("AssignProcessToJobObject", BOOL, HANDLE, HANDLE)
query = api("QueryInformationJobObject", BOOL, HANDLE, DWORD, c.c_void_p, DWORD, c.c_void_p)
open_process = api("OpenProcess", HANDLE, DWORD, BOOL, DWORD)
in_job = api("IsProcessInJob", BOOL, HANDLE, HANDLE, c.POINTER(BOOL))
terminate = api("TerminateProcess", BOOL, HANDLE, DWORD)
wait = api("WaitForSingleObject", DWORD, HANDLE, DWORD)
close = api("CloseHandle", BOOL, HANDLE)
pid = int(sys.argv[1])
owner = open_process(0x101, False, pid)  # PROCESS_SET_QUOTA | PROCESS_TERMINATE
job = None


def children():
    # JobObjectBasicProcessIdList contains two DWORDs followed by ULONG_PTRs.
    size = 1024
    while True:
        buf = c.create_string_buffer(size)
        if query(job, 3, buf, size, None):
            count = DWORD.from_buffer(buf, 4).value
            return set((c.c_size_t * count).from_buffer(buf, 8)) - {pid}
        if c.get_last_error() != 234:  # ERROR_MORE_DATA
            raise c.WinError(c.get_last_error())
        size *= 2


def stop_child(child):
    handle = open_process(0x101001, False, child)  # synchronize, query, terminate
    if not handle:
        if child in children():
            raise OSError()
        return
    try:
        # A PID may have been recycled between enumeration and OpenProcess.
        member = BOOL()
        if not in_job(handle, job, c.byref(member)):
            raise OSError()
        if member:
            # TerminateProcess may return ACCESS_DENIED while a sibling is
            # already exiting. Verify the process object's final state.
            terminate(handle, 1)
            if wait(handle, 5000) != 0:
                raise OSError()
    finally:
        close(handle)


for message in sys.stdin:
    try:
        if message.strip() == "begin":
            # A service explicitly left running in a previous turn stays in
            # the outer job. Closing its handle does not kill it.
            if not job or children():
                new = create(None, None)
                if not new or not assign(new, owner):
                    raise OSError()
                if job:
                    close(job)
                job = new
        elif message.strip() == "stop":
            while remaining := children():
                for child in remaining:
                    stop_child(child)
        print("ok", flush=True)
    except OSError:
        print("failed", flush=True)
        break
