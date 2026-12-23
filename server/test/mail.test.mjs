// Email over SMTP, against a small mail server running here: nothing leaves this computer.
import assert from 'node:assert/strict';
import net from 'node:net';

const got = [];
let refuse = false;
const smtp = net.createServer((s) => {
  let data = null, buf = '';
  const m = { auth: null, from: null, to: [], raw: '' };
  s.write('220 test ESMTP\r\n');
  s.on('error', () => {});
  s.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) {
        if (line === '.') { data = false; got.push({ ...m, to: [...m.to] }); m.to = []; m.raw = ''; s.write('250 ok\r\n'); } else m.raw += `${line.replace(/^\.\./, '.')}\n`;
      } else if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n');
      else if (/^AUTH PLAIN/i.test(line)) { m.auth = Buffer.from(line.split(' ')[2], 'base64').toString().split('\0').slice(1); s.write('235 ok\r\n'); }
      else if (/^MAIL FROM/i.test(line)) { m.from = line; s.write('250 ok\r\n'); }
      else if (/^RCPT TO/i.test(line)) { m.to.push(line); s.write(refuse ? '550 no such user\r\n' : '250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) s.end('221 bye\r\n');
      else s.write('250 ok\r\n');
    }
  });
});
await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
for (const k of ['RESEND_API_KEY', 'BREVO_API_KEY', 'MAIL_FROM']) delete process.env[k];
Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_USER: 'game@example.com', SMTP_PASS: 'test-only' });
const mail = await import('../src/mail.js');

assert.equal(await mail.sendMail({ to: 'player@example.com', subject: 'Karibu Bongo Life 👑', text: 'Habari!', html: '<b>Habari!</b>', headers: { 'List-Unsubscribe': '<https://example.com/u?t=1>' } }), true);
const [m] = got;
assert.deepEqual(m.auth, ['game@example.com', 'test-only']);
assert.match(m.from, /<game@example\.com>/);
assert.deepEqual(m.to.map((t) => /<(.+?)>/.exec(t)[1]), ['player@example.com']);
assert.match(m.raw, /From: Bongo Life <game@example\.com>/);
assert.match(m.raw, /Subject: =\?UTF-8\?/);
assert.match(m.raw, /List-Unsubscribe: <https:\/\/example\.com\/u\?t=1>/);
assert.match(m.raw, /text\/plain/); assert.match(m.raw, /text\/html/);
// The real welcome email, twice over the same connection.
assert.equal(await mail.sendMail({ to: 'two@example.com', ...mail.welcomeEmail({ name: 'Asha', username: 'asha', startMoney: 50_000 }) }), true);
assert.equal(got.length, 2);
// A refused address is reported, not thrown.
refuse = true;
assert.equal(await mail.sendMail({ to: 'gone@example.com', subject: 'x', text: 'x' }), false);
assert.match(mail.mailStatus().recent[0].error, /550/);
console.log('ALL OK');
process.exit(0);
