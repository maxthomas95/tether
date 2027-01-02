// Deterministic fake CLI for the end-to-end scenarios. No credentials or services.
// It prints its process id, echoes each line it receives, and obeys a few commands.
process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
process.stdin.resume();

const say = text => process.stdout.write(`\r\n[E2E:${text}]\r\n`);
let line = '';
let busy;

function run(command) {
  const exit = /^exit (\d+)$/.exec(command);
  if (exit) process.exit(Number(exit[1]));
  if (command === 'busy') {
    // Keep output flowing so Tether sees a working session.
    busy ??= setInterval(() => process.stdout.write('.'), 150);
  }
  say(`line ${command}`);
}

say(`ready ${process.pid}`);
process.stdin.on('data', data => {
  for (const char of data) {
    if (char === '\r' || char === '\n') {
      const command = line;
      line = '';
      run(command);
    } else if (char < ' ') {
      say(`key ${char.charCodeAt(0)}`);
    } else {
      line += char;
    }
  }
});
