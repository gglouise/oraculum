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
const houseInfo = {
    Calore: ['Linhagem Real · Vermelho e preto','Octavian, o Rei Fundador; Camille, a Rainha; Genevieve, a Consorte.'],
    Jacos: ['Branco e dourado','Celeste, a Fundadora; Ambrose, o Orador da Coroa.'],
    Merandus: ['Azul-escuro e branco','Isolde, a Primeira; Lucien, o Conselheiro; Dahlia, a Aranha.'],
    Samos: ['Preto e prata','Alaric, o Mestre das Forjas; Marcella, a Herdeira; Darius, o Fundador.'],
    Provos: ['Preto e dourado','Benedict, o Construtor; Helena, a Protetora.'],
    Welle: ['Verde e dourado','Elowen, a Guardiã do Bosque; Florian, o Senhor dos Pomares.'],
    Osanos: ['Azul e verde','Lorelei, a Senhora das Marés.'],
    Laris: ['Branco e cinza','Astrid, a Mensageira; Soren, o Navegador.'],
    Rhambos: ['Marrom e vermelho','Magnus, o Protetor.'],
    Haven: ['Preto','Selene, a Guardiã; Corvin, o Espião; Odette, a Espiã.'],
    Viper: ['Verde e preto','Freya, a Primeira.'],
    Arven: ['Branco','Agatha, a Juíza; Gideon, o Capitão.']
};
const playerQueries = ['!vagas','!avatares','!prateados','!vermelhos','!casa','!ficha'];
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

function characterText(row, includePrivate = true) {
    return [
        'Ficha ' + formatId(row.id) + ' — ' + (row.status || 'pendente'),
        'Nome: ' + row.name, 'Idade: ' + row.age, 'Sangue: ' + row.blood,
        'Linhagem: ' + (row.house || '—'), 'Avatar: ' + row.avatar,
        ...(includePrivate && row.power_rarity ? ['Raridade do poder: ' + row.power_rarity + ' (d100: ' + row.power_roll + ')'] : []),
        ...(row.status==='aprovado' && row.blood==='prateado' ? ['Poder: ' + housePowers[row.house]] : []),
        'Personalidade: ' + row.personality, 'Ambição: ' + row.ambition,
        '', 'Atributos', 'Força: ' + row.strength, 'Intelecto: ' + row.intellect,
        'Carisma: ' + row.charisma, 'Agilidade: ' + row.agility, 'Domínio: ' + row.mastery,
        ...(includePrivate && row.correction_reason ? ['Motivo da correção: ' + row.correction_reason] : [])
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

function readPage(args) {
    if (!args.length) return 1;
    if (args.length!==1 || !/^\d+$/.test(args[0])) return null;
    const page=Number(args[0]);
    return Number.isInteger(page) && page>=1 && page<=50 ? page : null;
}

const listName = r => formatId(r.id)+' — '+r.name;
const statusLabel = status => ({aprovado:'aprovada',pendente:'pendente',correcao:'em correção'})[status] || status;
const houseAvailable = (rows,house) => 3-rows.filter(r=>r.house===house).length;

async function queryPage(query,args,usage,title,format,reply) {
    const page=readPage(args);
    if (!page) return reply('Use '+usage+' [página].');
    const size=20;
    const {data,error,count}=await query.range((page-1)*size,page*size-1);
    check(error);
    if (!data.length) return reply('Nenhum resultado nesta página.');
    return reply([title+' — '+count+' resultado(s) · página '+page+' de '+Math.ceil(count/size),...data.map(format)].join('\n'));
}

async function publicQuery(sock,msg,chat,role,command,args,reply) {
    if (!['entrada','servicos'].includes(role)) {
        if (!chat.endsWith('@g.us') || (role && role!=='geral')) return reply('Este comando está disponível nos grupos Entrada e Serviços.');
        return;
    }

    if (command==='!ficha') {
        if (args.length!==1 || !/^#[0-9]{3}$/.test(args[0]) || args[0]==='#000') return reply('Use !ficha #001.');
        const id=Number(args[0].slice(1));
        // A consulta pública nunca inclui identificadores do jogador, raridade ou motivos de correção.
        const fields='id,name,age,blood,house,avatar,personality,ambition,strength,intellect,charisma,agility,mastery,status';
        const {data,error}=await supabase.from('characters').select(fields).eq('id',id).eq('status','aprovado').maybeSingle();
        check(error);
        if (data) return reply(characterText(data,false));
        const ids=await registrationIdentity(sock,msg,chat);
        if (!ids.length) return reply('Ficha não encontrada ou indisponível.');
        const own=await supabase.from('characters').select(fields+',player_jid,power_rarity,power_roll,correction_reason')
            .eq('id',id).neq('status','aprovado').overlaps('player_ids',ids).maybeSingle();
        check(own.error);
        if (!own.data) return reply('Ficha não encontrada ou indisponível.');
        // Envia exclusivamente à conta que foi identificada no comando.
        const recipient=ids.find(x=>x.endsWith('@lid'))||ids[0];
        const ok=await tryNotify(sock,recipient,characterText(own.data));
        return reply(ok?'Consulta enviada no privado.':'Não foi possível enviar a consulta no privado.');
    }
    if (command==='!avatares') {
        const q=supabase.from('characters').select('avatar,status',{count:'exact'}).order('avatar_key').order('id');
        return queryPage(q,args,command,'Avatares',r=>r.avatar+' — '+(r.status==='aprovado'?'ocupado':'reservado'),reply);
    }
    if (command==='!vermelhos') {
        const q=supabase.from('characters').select('id,name',{count:'exact'}).eq('blood','vermelho').eq('status','aprovado').order('id');
        return queryPage(q,args,command,'Vermelhos aprovados',listName,reply);
    }
    if (command==='!casa') {
        if (args.length!==1) return reply('Use !casa [nome]. Casas: '+houses.join(', ')+'.');
        const house=houses.find(h=>identityText(h)===identityText(args[0]));
        if (!house) return reply('Linhagem não encontrada. Casas: '+houses.join(', ')+'.');
        const {data,error}=await supabase.from('characters').select('id,name,status,house').eq('house',house).order('id');
        check(error);
        const members=data.filter(r=>r.status==='aprovado');
        const reserved=data.length-members.length;
        return reply(['Casa '+house,houseInfo[house][0],'Poder: '+housePowers[house],
            'Figuras históricas: '+houseInfo[house][1],'',
            'Vagas disponíveis: '+houseAvailable(data,house)+'/3',
            'Vagas reservadas: '+reserved,'Membros aprovados: '+members.length,
            ...(members.length ? members.map(listName) : ['Nenhum membro aprovado.'])].join('\n'));
    }
    if (args.length) return reply('Use '+command+'.');
    if (command==='!vagas') {
        const {data,error}=await supabase.from('characters').select('house').eq('blood','prateado');
        check(error);
        return reply(['Vagas disponíveis nas linhagens',...houses.map(h=>h+': '+houseAvailable(data,h)+'/3'),
            '','Prateados: '+(36-data.length)+'/36 vagas livres.','Vermelhos: sem limite de vagas (sujeitos ao limite geral de IDs).'].join('\n'));
    }
    if (command==='!prateados') {
        const {data,error}=await supabase.from('characters').select('id,name,house').eq('blood','prateado').eq('status','aprovado').order('id');
        check(error);
        const sections=houses.map(h=>{
            const members=data.filter(r=>r.house===h);
            return h+' ('+members.length+'/3)\n'+(members.length?members.map(listName).join('\n'):'Nenhum membro aprovado.');
        });
        return reply(['Prateados aprovados: '+data.length,...sections].join('\n\n'));
    }
}

// Reúne personagens que compartilham uma identidade de WhatsApp confirmada.
function groupPlayers(rows) {
    const groups=[];
    for (const row of rows) {
        const ids=new Set([row.player_jid,...(row.player_ids||[])].filter(Boolean));
        const merged={ids,characters:[row],jid:row.player_jid};
        for (let i=groups.length-1;i>=0;i--) {
            const g=groups[i];
            if ([...g.ids].some(x=>merged.ids.has(x))) {
                for (const x of g.ids) merged.ids.add(x);
                merged.characters.push(...g.characters);
                groups.splice(i,1);
            }
        }
        merged.characters.sort((a,b)=>a.id-b.id);
        merged.jid=[...merged.ids].find(x=>x.endsWith('@lid'))||merged.jid;
        groups.push(merged);
    }
    return groups.sort((a,b)=>a.characters[0].id-b.characters[0].id);
}

async function adminConsult(action,args,reply) {
    if (action==='reservas') {
        const q=supabase.from('characters').select('id,name,blood,house,avatar,status',{count:'exact'})
            .neq('status','aprovado').order('id');
        return queryPage(q,args,'!adm reservas','Reservas',r=>listName(r)+' — '+r.blood+(r.house?' / '+r.house:'')+' — '+statusLabel(r.status)+'\nAvatar: '+r.avatar,reply);
    }
    const page=readPage(args);
    if (!page) return reply('Use !adm jogadores [página].');
    const {data,error}=await supabase.from('characters').select('id,name,blood,status,player_jid,player_ids').order('id').range(0,998);
    check(error);
    const groups=groupPlayers(data);
    const size=20;
    const selected=groups.slice((page-1)*size,page*size);
    if (!selected.length) return reply('Nenhum jogador nesta página.');
    return reply(['Jogadores: '+groups.length+' · página '+page+' de '+Math.ceil(groups.length/size),
        ...selected.map(g=>'@'+g.jid.split('@')[0]+'\n'+g.characters.map(r=>listName(r)+' — '+r.blood+' ('+statusLabel(r.status)+')').join('\n'))
    ].join('\n\n'),selected.map(g=>g.jid));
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
    const privateText=approved ? 'Bem-vindo ao ' + (process.env.RPG_NAME?.trim() || 'Bloodborne') + '! Sua ficha '+label+' ('+data.name+') foi aprovada.'+powerText : 'A ficha '+label+' precisa de correção.\nMotivo: '+reason+'\nReenvie a ficha completa no grupo Entrada com !criar '+label+'.';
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
    if (!['!ping','!adm','!iniciar','!criar',...playerQueries].includes(command)) return;
    console.log('[Comando]', command, command === '!adm' ? (['grupo','add','rem','cargos','grupos','ajuda','aprovar','corrigir','inscricoes','ficha','apagar','jogadores','reservas'].includes(action) ? action : 'outro') : '', group ? 'grupo' : 'privado');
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

    if (playerQueries.includes(command)) {
        try {
            return await publicQuery(sock,msg,chat,role,command,[action,...args].filter(Boolean),reply);
        } catch(error) {
            console.error('[Consulta] falha de processamento:',error.message);
            if (['entrada','servicos'].includes(role)) return reply('Não foi possível realizar a consulta. Tente novamente.');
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

    if (['jogadores','reservas'].includes(action)) {
        if (role!=='conselho') return reply('Este comando está disponível apenas no Conselho.');
        try {
            return await adminConsult(action,args,reply);
        } catch(error) {
            console.error('[Consulta] falha administrativa:',error.message);
            return reply('Não foi possível realizar a consulta. Tente novamente.');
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
        return reply(['!adm grupo [função]', '!adm grupos', '!adm cargos', '!adm ajuda', '!adm inscricoes', '!adm ficha #001', '!adm aprovar #001', '!adm corrigir #001 [motivo]', '!adm apagar #001', '!adm jogadores [página]', '!adm reservas [página]',
            ...(isOwner ? ['!adm add @usuário', '!adm rem @usuário'] : [])].join('\n'));
    }
}
