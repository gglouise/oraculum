import { supabase } from './database.js';
import { normalizeMessageContent } from '@whiskeysockets/baileys';

const roles = ['entrada', 'conselho', 'oraculo', 'servicos', 'geral', 'correios'];
const ownerCache = new WeakMap();

function userJid(jid) {
    const match = typeof jid === 'string' && jid.match(/^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid)$/);
    return match ? match[1] + '@' + match[2] : null;
}

async function identities(sock, ...jids) {
    const ids = new Set(jids.map(userJid).filter(Boolean));
    const mapping = sock.signalRepository?.lidMapping;
    for (const jid of [...ids]) {
        try {
            const alt = jid.endsWith('@lid')
                ? await mapping?.getPNForLID?.(jid)
                : await mapping?.getLIDForPN?.(jid);
            const normalized = userJid(alt);
            if (normalized) ids.add(normalized);
        } catch {
            // Sem mapeamento confirmado, nunca presumimos uma identidade.
        }
    }
    return [...ids];
}

async function ownerIdentities(sock) {
    const number = (process.env.OWNER_NUMBER || '').trim();
    if (!/^\d{8,15}$/.test(number)) return [];
    const pn = number + '@s.whatsapp.net';
    const cached = ownerCache.get(sock);
    if (cached && cached.expires > Date.now()) return cached.ids;
    const ids = await identities(sock, pn);
    if (!ids.some(id => id.endsWith('@lid'))) {
        try {
            const [account] = await sock.onWhatsApp(number) || [];
            if (account && account.exists !== false) {
                for (const candidate of [account.jid, account.lid, account.id, account.phoneNumber]) {
                    const normalized = userJid(candidate);
                    if (normalized && !ids.includes(normalized)) ids.push(normalized);
                }
            }
        } catch {
            // O número configurado continua válido; LID desconhecido não recebe acesso.
        }
    }
    ownerCache.set(sock, { ids, expires: Date.now() + 60000 });
    return ids;
}

function check(error) {
    if (error) throw new Error('Erro no Supabase: ' + error.code);
}

async function groupRole(chat) {
    const { data, error } = await supabase.from('groups')
        .select('role').eq('jid', chat).maybeSingle();
    check(error);
    return data?.role || null;
}

async function administrators(ids) {
    if (!ids.length) return [];
    const { data, error } = await supabase.from('administrators')
        .select('jid').in('jid', ids);
    check(error);
    return data.map(row => row.jid);
}

export async function handleCommand(sock, msg) {
    if (!msg.message || msg.key.fromMe) return;
    const chat = msg.key.remoteJid;
    if (!chat) return;
    const group = chat.endsWith('@g.us');
    if (!group && !userJid(chat)) return;

    const message = normalizeMessageContent(msg.message) || msg.message;
    const text = (message.conversation ||
        message.extendedTextMessage?.text || '').trim();
    if (!text.startsWith('!')) return;

    const [command, action, ...args] = text.toLowerCase().split(/\s+/);
    if (command !== '!ping' && command !== '!adm') return;
    console.log('[Comando]', command, command === '!adm' ? (['grupo','add','rem','cargos','grupos','ajuda'].includes(action) ? action : 'outro') : '', group ? 'grupo' : 'privado');
    const reply = (message, mentions = []) => sock.sendMessage(chat, {
        text: message,
        ...(mentions.length ? { mentions } : {})
    });

    const role = group ? await groupRole(chat) : null;

    // O grupo Geral e os grupos ainda não cadastrados não respondem a jogadores.
    if (command === '!ping') {
        if (!group || (role && role !== 'geral')) await reply('Oraculum está online.');
        return;
    }

    const primary = group ? msg.key.participant : chat;
    const alternate = group ? msg.key.participantAlt : msg.key.remoteJidAlt;
    let sender = [...new Set([primary, alternate].map(userJid).filter(Boolean))];
    const number = (process.env.OWNER_NUMBER || '').trim();
    let founderIds = /^\d{8,15}$/.test(number) ? [number + '@s.whatsapp.net'] : [];
    let isOwner = sender.some(id => founderIds.includes(id));

    if (!isOwner) {
        sender = await identities(sock, ...sender);
        isOwner = sender.some(id => founderIds.includes(id));
    }

    // Em grupos que usam LID, tente o cadastro oficial do participante.
    if (!isOwner && group && sender.length && !sender.some(id => id.endsWith('@s.whatsapp.net'))) {
        try {
            const metadata = await sock.groupMetadata(chat);
            const participant = metadata.participants.find(p =>
                [p.id, p.jid, p.lid, p.phoneNumber].map(userJid)
                    .some(id => id && sender.includes(id)));
            if (participant) {
                sender = [...new Set([...sender, ...[participant.id, participant.jid,
                    participant.lid, participant.phoneNumber].map(userJid).filter(Boolean)])];
            }
        } catch {
            console.log('[Comando] identificação pelo grupo indisponível.');
        }
        isOwner = sender.some(id => founderIds.includes(id));
    }

    if (!isOwner) {
        founderIds = await ownerIdentities(sock);
        isOwner = sender.some(id => founderIds.includes(id));
    }
    const isAdmin = isOwner || (await administrators(sender)).length > 0;
    console.log('[Permissão]', isOwner ? 'fundadora' : isAdmin ? 'administrador' : 'não autorizado');
    if (!isAdmin) {
        if (!group || (role && role !== 'geral') || (action === 'grupo' && !role)) await reply('Você não possui permissão para utilizar este comando.');
        return;
    }

    // Exceção de configuração: pode ser executado no próprio grupo.
    if (action === 'grupo') {
        if (!group) return reply('Envie este comando dentro do grupo que deseja cadastrar.');
        const chosen = (args[0] || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (!roles.includes(chosen) || args.length !== 1) {
            return reply('Use !adm grupo [entrada/conselho/oraculo/servicos/geral/correios].');
        }
        if (!isOwner && (chosen === 'conselho' || role === 'conselho')) {
            return reply('Somente a fundadora pode configurar o Conselho.');
        }
        const { error } = await supabase.from('groups').upsert({ jid: chat, role: chosen });
        if (error?.code === '23505') return reply('Essa função já está vinculada a outro grupo.');
        check(error);
        return reply('Grupo configurado: ' + chosen + '.');
    }

    // Configuração inicial no privado da fundadora; depois, comandos no Conselho.
    if (role !== 'conselho') {
        const { data: council, error } = await supabase.from('groups')
            .select('jid').eq('role', 'conselho').maybeSingle();
        check(error);
        if (!(isOwner && !group && !council)) {
            if (role && role !== 'geral' || !group) await reply('Este comando está disponível apenas no Conselho.');
            return;
        }
    }

    if (action === 'add' || action === 'rem') {
        if (!isOwner) return reply('Somente a fundadora pode conceder ou remover cargos.');
        const mentions = message.extendedTextMessage?.contextInfo?.mentionedJid || [];
        if (mentions.length !== 1) return reply('Mencione exatamente uma pessoa: !adm ' + action + ' @usuário.');
        const ids = await identities(sock, mentions[0]);
        if (!ids.length) return reply('Não foi possível identificar a pessoa mencionada.');
        if (ids.some(id => founderIds.includes(id))) return reply('O cargo de fundadora não pode ser alterado.');
        const existing = await administrators(ids);

        if (action === 'add') {
            if (existing.length) return reply('Esta pessoa já é administradora.');
            const jid = ids.find(id => id.endsWith('@lid')) || ids[0];
            const { error } = await supabase.from('administrators').upsert({ jid });
            check(error);
            return reply('Administrador adicionado.');
        }

        if (!existing.length) return reply('Esta pessoa não possui cargo administrativo.');
        const { error } = await supabase.from('administrators').delete().in('jid', existing);
        check(error);
        return reply('Administrador removido.');
    }

    if (action === 'cargos') {
        const { data, error } = await supabase.from('administrators').select('jid').order('created_at');
        check(error);
        const ids = data.map(row => row.jid);
        return reply(['Fundadora: configurada no servidor.', 'Administradores:', 
            ...(ids.length ? ids.map(id => '@' + id.split('@')[0]) : ['Nenhum.'])].join('\n'), ids);
    }

    if (action === 'grupos') {
        const { data, error } = await supabase.from('groups').select('role');
        check(error);
        const configured = new Set(data.map(row => row.role));
        return reply(roles.map(role => role + ': ' + (configured.has(role) ? 'configurado' : 'pendente')).join('\n'));
    }

    if (action === 'ajuda' || !action) {
        return reply(['!adm grupo [função]', '!adm grupos', '!adm cargos', '!adm ajuda',
            ...(isOwner ? ['!adm add @usuário', '!adm rem @usuário'] : [])].join('\n'));
    }
}
