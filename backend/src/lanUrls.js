// The addresses other devices on the same Wi-Fi can use to reach this computer.
const os = require('os');

function addresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && !name.startsWith('utun') && !name.startsWith('docker')) out.push(a.address);
    }
  }
  // home / office Wi-Fi ranges first
  return out.sort((x, y) => Number(!/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(x)) - Number(!/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(y)));
}

module.exports = (port) => addresses().map((ip) => `http://${ip}:${port}`);
module.exports.addresses = addresses;
