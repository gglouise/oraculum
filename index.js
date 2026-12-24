import 'dotenv/config';
import makeWASocket, {
    BufferJSON,
    initAuthCreds,
    proto,
    DisconnectReason
} from '@whiskeysockets/baileys';
import express from 'express';
import pino from 'pino';
import { handleCommand } from './commands.js';
import { supabase } from './database.js';

// Servidor
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
    res.send('Oraculum está online.');
});

app.listen(PORT, () => {
    console.log(`Servidor iniciado na porta ${PORT}`);
});

// Sessão persistente: credenciais e chaves do WhatsApp no Supabase.
async function useDatabaseAuthState() {
    const table = () => supabase.from('whatsapp_session');
    const encode = value => JSON.parse(JSON.stringify(value, BufferJSON.replacer));
    const decode = value => JSON.parse(JSON.stringify(value), BufferJSON.reviver);
    const keyName = (type, id) => `signal:${type}:${encodeURIComponent(id)}`;

    let pending = Promise.resolve();
    const enqueue = work => {
        pending = pending.then(work);
        return pending;
    };

    const check = error => {
        if (error) throw new Error('Falha no armazenamento da sessão: ' + error.code);
    };

    const { data, error } = await table()
        .select('value').eq('key', 'creds').maybeSingle();
    check(error);

    const creds = data ? decode(data.value) : initAuthCreds();
    console.log(creds.registered
        ? 'Sessão do WhatsApp recuperada do Supabase.'
        : 'Supabase conectado; aguardando pareamento.');

    const state = {
        creds,
        keys: {
            async get(type, ids) {
                await pending;
                const result = {};
                // Lotes pequenos evitam URLs grandes no PostgREST.
                for (let i = 0; i < ids.length; i += 50) {
                    const batch = ids.slice(i, i + 50);
                    const names = batch.map(id => keyName(type, id));
                    const { data, error } = await table()
                        .select('key,value').in('key', names);
                    check(error);
                    const found = new Map(data.map(row => [row.key, row.value]));
                    for (const id of batch) {
                        let value = found.get(keyName(type, id));
                        if (value == null) continue;
                        value = decode(value);
                        if (type === 'app-state-sync-key') {
                            value = proto.Message.AppStateSyncKeyData.fromObject(value);
                        }
                        result[id] = value;
                    }
                }
                return result;
            },
            set(values) {
                const writes = [];
                const removals = [];
                for (const [type, entries] of Object.entries(values)) {
                    for (const [id, value] of Object.entries(entries)) {
                        const key = keyName(type, id);
                        if (value == null) removals.push(key);
                        else writes.push({ key, value: encode(value) });
                    }
                }
                return enqueue(async () => {
                    if (writes.length) {
                        const { error } = await table().upsert(writes);
                        check(error);
                    }
                    for (let i = 0; i < removals.length; i += 50) {
                        const { error } = await table().delete()
                            .in('key', removals.slice(i, i + 50));
                        check(error);
                    }
                });
            }
        }
    };

    function saveCreds() {
        const value = encode(creds);
        return enqueue(async () => {
            const { error } = await table().upsert({ key: 'creds', value });
            check(error);
        });
    }
    return { state, saveCreds, flush: () => pending };
}

// Conexão com o WhatsApp
async function startBot() {

    const { state, saveCreds, flush } = await useDatabaseAuthState();

    const phone = (process.env.PHONE_NUMBER || '').trim();

    if (!state.creds.registered && !/^\d{8,15}$/.test(phone)) {
        console.log('Configure PHONE_NUMBER no Render (DDI + DDD + número, somente dígitos).');
        return;
    }

    let pairingRequested = false;

    const sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' })
    });

    sock.ev.on('creds.update', () => {
        saveCreds().catch(error => {
            console.error(error.message);
            process.exit(1);
        });
    });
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

    sock.ev.on('connection.update', async (update) => {

        const { connection, lastDisconnect, qr } = update;

        if (qr && !state.creds.registered && !pairingRequested) {
            pairingRequested = true;

            try {
                const code = await sock.requestPairingCode(phone);
                console.log('Código de pareamento:', code);
            } catch (error) {
                pairingRequested = false;
                console.error('Não foi possível solicitar o código:', error.message);
            }
        }

        if (connection === 'open') {
            try {
                await saveCreds();
                console.log('Oraculum conectado ao WhatsApp! Sessão salva no Supabase.');
            } catch (error) {
                console.error(error.message);
                process.exit(1);
            }
        }

        if (connection === 'close') {

            const status =
                lastDisconnect?.error?.output?.statusCode;

            if (status !== DisconnectReason.loggedOut &&
                status !== DisconnectReason.connectionReplaced) {
                try {
                    await flush();
                } catch (error) {
                    console.error(error.message);
                    process.exit(1);
                }
                console.log('Reconectando Oraculum...');
                setTimeout(() => startBot().catch(error => console.error(error.message)), 5000);
            } else {
                console.log('Sessão encerrada.');
            }
        }
    });
}

startBot().catch(error => console.error(error.message));
