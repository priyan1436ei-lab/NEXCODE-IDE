"""Loopback-free stdio DAP launch smoke. Run with a Python environment containing debugpy."""
import json
import pathlib
import subprocess
import sys
import tempfile
import threading

def smoke(root):
    source = root / 'main.py'
    source.write_text('value = 40\nanswer = value + 2\nprint(answer)\n', encoding='utf8')
    proc = subprocess.Popen([sys.executable, '-I', '-m', 'debugpy.adapter'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    timeout = threading.Timer(45, proc.kill)
    timeout.start()
    sequence = 0

    def send(command, **arguments):
        nonlocal sequence
        sequence += 1
        data = json.dumps(dict(seq=sequence, type='request', command=command, arguments=arguments)).encode()
        proc.stdin.write(('Content-Length: %d\r\n\r\n' % len(data)).encode()+data)
        proc.stdin.flush()
        return sequence

    def wait(key, expected):
        while True:
            headers = {}
            while True:
                line = proc.stdout.readline()
                if not line:
                    raise RuntimeError('Adapter stopped or timed out')
                if line == b'\r\n':
                    break
                name, val = line.decode().split(':',1)
                headers[name.lower()] = val.strip()
            payload = json.loads(proc.stdout.read(int(headers['content-length'])))
            if payload.get('success') is False:
                raise RuntimeError(payload.get('message'))
            if payload.get(key) == expected:
                return payload.get('body', {})

    def call(command, **args):
        return wait('request_seq',send(command,**args))
    try:
        call('initialize', adapterID='debugpy', linesStartAt1=True,columnsStartAt1=True,pathFormat='path')
        send('launch',name='NEXCODE smoke',program=str(source),cwd=str(root),console='internalConsole',justMyCode=True)
        wait('event','initialized')
        call('setBreakpoints',source=dict(path=str(source)),breakpoints=[dict(line=2)])
        call('configurationDone')
        event = wait('event','stopped')
        assert event['reason']=='breakpoint'
        frame = call('stackTrace',threadId=event['threadId'])['stackFrames'][0]
        assert frame['line']==2
        scopes = call('scopes',frameId=frame['id'])['scopes']
        variables = call('variables',variablesReference=scopes[0]['variablesReference'])['variables']
        assert any(v['name']=='value' and v['value']=='40' for v in variables)
        assert call('evaluate',expression='value+2',frameId=frame['id'],context='watch')['result']=='42'
        call('continue',threadId=event['threadId'])
        wait('event','terminated')
        print('PASS: Python launch, breakpoint, stack, locals, watch, continue and termination')
    finally:
        timeout.cancel()
        proc.stdin.close()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()

if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='nexcode debug ') as tmp:
        smoke(pathlib.Path(tmp))
