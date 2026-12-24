export async function handleCommand(sock, msg) {

    if (!msg.message || msg.key.fromMe) return;

    const chat = msg.key.remoteJid;

    const text =
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text ||
        '';

    if (!text.startsWith('!')) return;

    const args = text.trim().split(/\s+/);
    const command = args.shift().toLowerCase();

    switch (command) {

        case '!ping':
            await sock.sendMessage(chat, {
                text: 'Oraculum está online.'
            });
            break;

        default:
            break;
    }
}
