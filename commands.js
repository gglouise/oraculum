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


const houses = ['Calore','Jacos','Merandus','Samos','Provos','Welle','Osanos','Laris','Rhambos','Haven','Viper','Arven'];
const housePowers = {
    Calore: 'Os Ardentes — manipulação do fogo.',
    Jacos: 'Os Cantores — hipnose através das palavras.',
    Merandus: 'Os Murmuradores — controle da mente.',
    Samos: 'Os Magnetrons — manipulação de metais.',
    Provos: 'Os Telecs — movimentação de objetos com a mente.',
    Welle: 'Os Verdes — manipulação da natureza.',
    Osanos: 'Os Ninfoides — manipulação da água.',
    Laris: 'Os Dobra-ventos — manipulação do vento.',
    Rhambos: 'Os Gigantes — manipulação da terra.',
    Haven: 'Os Sombrios — manipulação da luz e das sombras.',
    Viper: 'Os Animos — controle de animais.',
    Arven: 'Os Silenciadores — desativação dos poderes de outras pessoas.'
};
const labels = {
    nome: 'name', 'nome do personagem': 'name', idade: 'age', sangue: 'blood',
    linhagem: 'house', casa: 'house', avatar: 'avatar', personalidade: 'personality',
    ambicao: 'ambition', forca: 'strength', intelecto: 'intellect',
    carisma: 'charisma', agilidade: 'agility', dominio: 'mastery'
};
const attributes = ['strength','intellect','charisma','agility','mastery'];
const form = [
    'Nome:', 'Idade:', 'Sangue:', 'Linhagem:', 'Avatar:', 'Personalidade:', 'Ambição:',
    '', 'Atributos', 'Força:', 'Intelecto:', 'Carisma:', 'Agilidade:', 'Domínio:'
].join('\n');
const identityText = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
const formatId = id => '#' + String(id).padStart(3,'0');

function parseForm(body) {
    const fields = {};
    let current;
    for (const raw of body.split(/\r?\n/)) {
        if (!raw.trim()) continue;
        const line = raw.trim().replace(/^[⟢•*_\- ]+/u,'');
        if (/^atributos\s*[:*_]*$/i.test(line)) { current = null; continue; }
        const match = line.match(/^([^:]+):\s*(.*)$/);
        const label = match && identityText(match[1].replace(/[*_]/g,''));
        const field = label && Object.hasOwn(labels,label) ? labels[label] : null;
        if (field) {
            if (Object.hasOwn(fields,field)) throw new Error('Um campo da ficha foi repetido.');
            current = field;
            fields[field] = match[2].trim().replace(/^[*_]+|[*_]+$/g,'').trim();
        } else if (current === 'personality' || current === 'ambition') {
            fields[current] += '\n' + raw.trim();
        } else {
            throw new Error('Use os nomes dos campos do modelo enviado pelo bot.');
        }
    }
    for (const [label,field] of Object.entries(labels)) {
        if (['nome do personagem','casa','linhagem'].includes(label)) continue;
        if (!fields[field]?.trim()) throw new Error('Preencha o campo ' + label + '.');
    }
    if (fields.name.length > 120 || fields.avatar.length > 120) throw new Error('Nome e avatar devem ter até 120 caracteres.');
    if (fields.personality.length > 2000 || fields.ambition.length > 2000) throw new Error('Personalidade e ambição devem ter até 2.000 caracteres cada.');
    if (!/^\d+$/.test(fields.age) || !Number.isInteger(Number(fields.age)) || Number(fields.age)<1 || Number(fields.age)>2147483647) throw new Error('Informe uma idade inteira positiva.');
    fields.age = Number(fields.age);
    fields.blood = identityText(fields.blood);
    if (!['prateado','vermelho'].includes(fields.blood)) throw new Error('Sangue deve ser prateado ou vermelho.');
    const house = identityText(fields.house || '')==='aleatoria' ? 'aleatoria' : houses.find(h=>identityText(h)===identityText(fields.house || ''));
    if (fields.blood==='prateado' && !house) throw new Error('Escolha uma linhagem válida: ' + houses.join(', ') + ' ou Aleatória.');
    if (fields.blood==='vermelho' && fields.house && !['-','—','nenhuma','nao se aplica'].includes(identityText(fields.house))) throw new Error('Vermelhos não possuem linhagem.');
    fields.house = fields.blood==='prateado' ? house : null;
    if (!/^[\p{L}\p{M}][\p{L}\p{M} .’'-]*$/u.test(fields.avatar) || /(?:www\.|https?\b)/i.test(fields.avatar)) throw new Error('Informe somente o nome de uma pessoa real como avatar, sem links.');
    for (const field of attributes) {
        if (!/^[0-5]$/.test(fields[field])) throw new Error('Cada atributo deve ser um número inteiro entre 0 e 5.');
        fields[field] = Number(fields[field]);
    }
    if (attributes.reduce((sum,key)=>sum+fields[key],0)!==15) throw new Error('A soma dos cinco atributos deve ser exatamente 15.');
    fields.name_key = identityText(fields.name);
    fields.avatar_key = identityText(fields.avatar).replace(/[’']/g,"'");
    return fields;
}

function characterText(row) {
    return [
        'Ficha ' + formatId(row.id) + ' — ' + (row.status || 'pendente'),
        'Nome: ' + row.name, 'Idade: ' + row.age, 'Sangue: ' + row.blood,
        'Linhagem: ' + (row.house || '—'), 'Avatar: ' + row.avatar,
        ...(row.power_rarity ? ['Raridade do poder: ' + row.power_rarity + ' (d100: ' + row.power_roll + ')'] : []),
        ...(row.status==='aprovado' && row.blood==='prateado' ? ['Poder: ' + housePowers[row.house]] : []),
        'Personalidade: ' + row.personality, 'Ambição: ' + row.ambition,
        '', 'Atributos', 'Força: ' + row.strength, 'Intelecto: ' + row.intellect,
        'Carisma: ' + row.charisma, 'Agilidade: ' + row.agility, 'Domínio: ' + row.mastery,
        ...(row.correction_reason ? ['Motivo da correção: ' + row.correction_reason] : [])
    ].join('\n');
}

async function getGroup(role) {
    const {data,error} = await supabase.from('groups').select('jid').eq('role',role).maybeSingle();
    check(error);
    return data?.jid || null;
}

async function registrationIdentity(sock,msg,chat) {
    let ids = await identities(sock,msg.key.participant,msg.key.participantAlt);
    if (ids.length && !ids.some(x=>x.endsWith('@lid'))) {
        try {
            const pn = ids.find(x=>x.endsWith('@s.whatsapp.net'));
            if (pn) {
                const [account] = await sock.onWhatsApp(pn.split('@')[0]) || [];
                if (account && account.exists !== false) {
                    ids = [...new Set([...ids,...[account.jid,account.lid,account.id].map(userJid).filter(Boolean)])];
                }
            }
        } catch { /* usa somente os IDs confirmados */ }
    }
    if (ids.length && !ids.some(x=>x.endsWith('@s.whatsapp.net'))) {
        try {
            const participant = (await sock.groupMetadata(chat)).participants.find(p=>
                [p.id,p.jid,p.lid,p.phoneNumber].map(userJid).some(id=>id && ids.includes(id)));
            if (participant) ids=[...new Set([...ids,...[participant.id,participant.jid,participant.lid,participant.phoneNumber].map(userJid).filter(Boolean)])];
        } catch { /* usa somente os IDs confirmados */ }
    }
    return ids;
}

async function tryNotify(sock,jid,text,mentions=[]) {
    if (!jid) return false;
    try {
        await sock.sendMessage(jid,{text,...(mentions.length ? {mentions} : {})});
        return true;
    } catch {
        console.log('[Inscrição] falha de entrega de notificação.');
        return false;
    }
}

async function registrationCommand(sock,msg,chat,role,command,text,reply) {
    if (role!=='entrada') {
        if (!chat.endsWith('@g.us') || (role && role!=='geral')) await reply('Este comando está disponível no grupo Entrada.');
        return;
    }
    if (command==='!iniciar') return reply('Envie !criar seguido da ficha preenchida.\nDistribua 15 pontos, de 0 a 5 por atributo.\nLinhagem somente para prateados (nome da casa ou Aleatória).\n\n'+form);
    const match=text.match(/^!criar\b[ \t]*(#[0-9]{3})?[ \t]*(?:\r?\n)?([\s\S]*)$/i);
    if (!match || !match[2].trim()) return reply('Envie !criar seguido da ficha completa. Para corrigir: !criar #001 seguido da ficha corrigida.');
    let ficha;
    try { ficha=parseForm(match[2]); } catch(e) { return reply(e.message); }
    const id=match[1] ? Number(match[1].slice(1)) : null;
    if (id===0) return reply('Informe um ID de #001 a #999.');
    const council=await getGroup('conselho');
    if (!council) return reply('O Conselho ainda não foi configurado. Avise a administração.');
    const ids=await registrationIdentity(sock,msg,chat);
    if (!ids.length) return reply('Não foi possível identificar sua conta. Avise a administração.');
    const jid=ids.find(id=>id.endsWith('@lid'))||ids[0];
    const {data,error}=await supabase.rpc('submit_character',{p_ids:ids,p_jid:jid,p_id:id,p_ficha:ficha});
    check(error);
    if (!data.ok) return reply(data.message);
    const label=formatId(data.id);
    const sent=await tryNotify(sock,council,characterText({...ficha,...data,status:'pendente'})+'\n\nConfira se o avatar corresponde a uma pessoa real.\n!adm aprovar '+label+'\n!adm corrigir '+label+' [motivo]');
    const resultLines = [
        ...(ficha.house==='aleatoria' ? [(data.house_drawn ? 'Linhagem sorteada: ' : 'Linhagem mantida: ') + data.house] : []),
        ...(data.power_rarity ? ['D100: ' + data.power_roll, 'Raridade do poder: ' + data.power_rarity] : [])
    ];
    await reply(['Inscrição '+label+' recebida. Vaga e avatar reservados.',...resultLines,'Aguarde a análise do Conselho.'+(sent?'':' A entrega ao Conselho falhou; a administração pode consultar a ficha.')].join('\n'));
}

async function registrationAdmin(sock,action,args,text,reply) {
    if (action==='inscricoes') {
        const page=args[0] ? Number(args[0]) : 1;
        if (!Number.isInteger(page)||page<1||page>34||args.length>1) return reply('Use !adm inscricoes [página].');
        const {data,error,count}=await supabase.from('characters').select('id,name,blood,house,status',{count:'exact'})
            .neq('status','aprovado').order('id').range((page-1)*30,page*30-1);
        check(error);
        if (!data.length) return reply('Nenhuma inscrição nesta página.');
        return reply('Inscrições — página '+page+' de '+Math.ceil(count/30)+'\n'+data.map(r=>formatId(r.id)+' — '+r.name+' ('+r.status+')').join('\n'));
    }
    const idArg=args[0];
    if (!/^#[0-9]{3}$/.test(idArg||'') || idArg==='#000') return reply('Informe o ID da inscrição, por exemplo #001.');
    const id=Number(idArg.slice(1));
    if (action==='apagar') {
        if (args.length===1) {
            const {data,error}=await supabase.from('characters').select('id,name,status').eq('id',id).maybeSingle();
            check(error);
            if (!data) return reply('Ficha não encontrada.');
            return reply('Atenção: a ficha '+formatId(id)+' ('+data.name+') será apagada permanentemente. A vaga e o avatar serão liberados e o ID não será reutilizado. Para confirmar, envie !adm apagar '+formatId(id)+' confirmar.');
        }
        if (args.length!==2 || args[1]!=='confirmar') return reply('Use !adm apagar #001 e depois !adm apagar #001 confirmar.');
        const {data,error}=await supabase.from('characters').delete().eq('id',id).select('id').maybeSingle();
        check(error);
        return reply(data ? 'Ficha '+formatId(id)+' apagada definitivamente. Nome, avatar e vaga liberados.' : 'Ficha não encontrada.');
    }
    if (action==='ficha') {
        if (args.length!==1) return reply('Use !adm ficha #001.');
        const {data,error}=await supabase.from('characters').select('*').eq('id',id).maybeSingle();
        check(error);
        return reply(data ? characterText(data) : 'Ficha não encontrada.');
    }
    if (action==='aprovar' && args.length!==1) return reply('Use !adm aprovar #001.');
    const reason=action==='corrigir' ? text.match(/^!adm\s+corrigir\s+#[0-9]{3}\s+([\s\S]+)$/i)?.[1]?.trim() : null;
    if (action==='corrigir' && (!reason || reason.length>2000)) return reply('Use !adm corrigir #001 [motivo de até 2.000 caracteres].');
    const status=action==='aprovar'?'aprovado':'correcao';
    const {data,error}=await supabase.from('characters')
        .update({status,correction_reason:reason,updated_at:new Date().toISOString()})
        .eq('id',id).eq('status','pendente').select('*').maybeSingle();
    check(error);
    if (!data) return reply('Não há uma ficha pendente com esse ID.');
    const label=formatId(id);
    const approved=status==='aprovado';
    const entry=await getGroup('entrada');
    const mention='@'+data.player_jid.split('@')[0];
    const powerText=approved && data.blood==='prateado' ? '\nPoder: '+housePowers[data.house] : '';
    const groupText=approved ? mention+' — sua ficha '+label+' foi aprovada.'+powerText : mention+' — sua ficha '+label+' precisa de correção. Confira a mensagem privada.';
    const privateText=approved ? 'Bem-vindo ao Bloodborne! Sua ficha '+label+' ('+data.name+') foi aprovada.'+powerText : 'A ficha '+label+' precisa de correção.\nMotivo: '+reason+'\nReenvie a ficha completa no grupo Entrada com !criar '+label+'.';
    const results=await Promise.all([tryNotify(sock,entry,groupText,[data.player_jid]),tryNotify(sock,data.player_jid,privateText)]);
    return reply('Ficha '+label+(approved?' aprovada.':' enviada para correção.')+(results.every(Boolean)?'':' Uma ou mais notificações não foram entregues.'));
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
    if (!['!ping','!adm','!iniciar','!criar'].includes(command)) return;
    console.log('[Comando]', command, command === '!adm' ? (['grupo','add','rem','cargos','grupos','ajuda','aprovar','corrigir','inscricoes','ficha','apagar'].includes(action) ? action : 'outro') : '', group ? 'grupo' : 'privado');
    const reply = (message, mentions = []) => sock.sendMessage(chat, {
        text: message,
        ...(mentions.length ? { mentions } : {})
    });

    const role = group ? await groupRole(chat) : null;

    if (command === '!iniciar' || command === '!criar') {
        try {
            return await registrationCommand(sock,msg,chat,role,command,text,reply);
        } catch (error) {
            console.error('[Inscrição] falha de processamento:', error.message);
            if (role === 'entrada') return reply('Não foi possível processar a inscrição. Consulte a administração antes de reenviar.');
            return;
        }
    }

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

    if (['inscricoes','ficha','aprovar','corrigir','apagar'].includes(action)) {
        try {
            return await registrationAdmin(sock,action,args,text,reply);
        } catch (error) {
            console.error('[Inscrição] falha administrativa:', error.message);
            return reply('Não foi possível concluir a operação. Consulte a ficha antes de tentar novamente.');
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
        return reply(['!adm grupo [função]', '!adm grupos', '!adm cargos', '!adm ajuda', '!adm inscricoes', '!adm ficha #001', '!adm aprovar #001', '!adm corrigir #001 [motivo]', '!adm apagar #001',
            ...(isOwner ? ['!adm add @usuário', '!adm rem @usuário'] : [])].join('\n'));
    }
}
