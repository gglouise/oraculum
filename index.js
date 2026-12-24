import 'dotenv/config';
import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason
} from '@whiskeysockets/baileys';
import express from 'express';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { handleCommand } from './commands.js';

// Servidor
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
    res.send('Oraculum está online.');
});

app.listen(PORT, () => {
    console.log(`Servidor iniciado na porta ${PORT}`);
});

// Conexão com o WhatsApp
async function startBot() {

    const { state, saveCreds } =
        await useMultiFileAuthState('./auth');

    const sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' })
    });

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('messages.upsert', async ({ messages, type }) => {

    if (type !== 'notify') return;

    for (const msg of messages) {
        try {
            await handleCommand(sock, msg);
        } catch (error) {
            console.error('Erro no comando:', error);
        }
    }
});

    sock.ev.on('connection.update', (update) => {

        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            qrcode.generate(qr, { small: true });
        }

        if (connection === 'open') {
            console.log('Oraculum conectado ao WhatsApp!');
        }

        if (connection === 'close') {

            const status =
                lastDisconnect?.error?.output?.statusCode;

            if (status !== DisconnectReason.loggedOut) {
                console.log('Reconectando Oraculum...');
                setTimeout(startBot, 5000);
            } else {
                console.log('Sessão encerrada.');
            }
        }
    });
}

startBot().catch(console.error);
