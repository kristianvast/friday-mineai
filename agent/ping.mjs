// Java server-list status handshake only. No account login.
import net from 'node:net';
const host = process.env.MINECRAFT_HOST ?? 'localhost', port = Number(process.env.MINECRAFT_PORT ?? 25565);
const botName = (process.env.BOT_USERNAME ?? 'Friday').toLowerCase();
const socket = net.connect(port, host);
socket.setTimeout(8000, () => socket.destroy(new Error('status ping timed out')));
const h = Buffer.from(host);
socket.on('connect', () => socket.write(Buffer.concat([
  Buffer.from([h.length + 6, 0, 0x7f, h.length]), h,
  Buffer.from([port >> 8, port & 255, 1, 1, 0])
])));
let bytes = Buffer.alloc(0);
function varint(offset) {
  let value = 0;
  for (let i=0; i<5 && offset+i<bytes.length; i++) {
    const b=bytes[offset+i]; value |= (b & 127) << (7*i);
    if (!(b & 128)) return [value,offset+i+1];
  }
}
socket.on('data', chunk => {
  bytes=Buffer.concat([bytes,chunk]);
  const len=varint(0); if (!len || bytes.length<len[0]+len[1]) return;
  const [size,offset]=varint(len[1]+1);
  const s=JSON.parse(bytes.subarray(offset,offset+size));
  const names=(s.players.sample||[]).map(p=>p.name);
  console.log(JSON.stringify({version:s.version.name,online:s.players.online,names}));
  socket.end();
  if(names.some(n=>n.toLowerCase()===botName) || names.length<s.players.online) process.exitCode=2;
});
