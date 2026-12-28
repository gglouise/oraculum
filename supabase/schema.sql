-- Estrutura inicial do Oraculum para um projeto Supabase vazio.
-- Contém definições e a inicialização do contador, sem dados de jogadores.

begin;

create table public.whatsapp_session (
  key text primary key,
  value jsonb not null
);
alter table public.whatsapp_session enable row level security;
revoke all on table public.whatsapp_session from public, anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_session to service_role;

create table public.administrators (
  jid text primary key check (jid ~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$'),
  created_at timestamptz not null default now()
);
create table public.groups (
  jid text primary key check (jid ~ '^[0-9-]+@g[.]us$'),
  role text not null check (role in ('entrada','conselho','oraculo','servicos','geral','correios')),
  created_at timestamptz not null default now()
);
alter table public.administrators enable row level security;
alter table public.groups enable row level security;
revoke all on table public.administrators, public.groups from public, anon, authenticated;
grant select, insert, update, delete on table public.administrators, public.groups to service_role;

create unique index groups_unique_non_general_role on public.groups (role) where role <> 'geral';

create table public.characters (
  id integer primary key check (id between 1 and 999),
  player_jid text not null,
  player_ids text[] not null check (cardinality(player_ids) > 0 and player_jid = any(player_ids)),
  name text not null check (length(trim(name)) between 1 and 120),
  name_key text not null unique check (length(name_key) > 0),
  age integer not null check (age > 0),
  blood text not null check (blood in ('prateado','vermelho')),
  house text check (house in ('Calore','Jacos','Merandus','Samos','Provos','Welle','Osanos','Laris','Rhambos','Haven','Viper','Arven')),
  avatar text not null check (length(trim(avatar)) between 1 and 120),
  avatar_key text not null unique check (length(avatar_key) > 0),
  personality text not null check (length(trim(personality)) between 1 and 2000),
  ambition text not null check (length(trim(ambition)) between 1 and 2000),
  strength integer not null check (strength between 0 and 5),
  intellect integer not null check (intellect between 0 and 5),
  charisma integer not null check (charisma between 0 and 5),
  agility integer not null check (agility between 0 and 5),
  mastery integer not null check (mastery between 0 and 5),
  status text not null default 'pendente' check (status in ('pendente','correcao','aprovado')),
  correction_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (strength + intellect + charisma + agility + mastery = 15),
  check ((blood='prateado' and house is not null) or (blood='vermelho' and house is null))
);
alter table public.characters enable row level security;
revoke all on table public.characters from public, anon, authenticated;
grant select, insert, update on table public.characters to service_role;

alter table public.characters add column power_roll smallint;
alter table public.characters add constraint character_power_roll_check check ((blood='vermelho' and power_roll is not null and power_roll between 1 and 100) or (blood='prateado' and power_roll is null));
alter table public.characters add column power_rarity text generated always as (case when power_roll<=70 then 'comum' when power_roll<=95 then 'raro' when power_roll<=100 then 'lendário' end) stored;
create table public.character_id_counter (singleton boolean primary key default true check(singleton),last_id integer not null check(last_id between 0 and 999));
insert into public.character_id_counter(singleton,last_id) values (true, 0);
alter table public.character_id_counter enable row level security;
revoke all on public.character_id_counter from public,anon,authenticated;
grant select,update on public.character_id_counter to service_role;
grant delete on public.characters to service_role;
create function public.submit_character(p_ids text[], p_jid text, p_id integer, p_ficha jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare
  v_id integer;
  v_roll integer;
  v_drawn boolean := false;
  v_existing public.characters%rowtype;
  v_blood text := p_ficha->>'blood';
  v_house text := p_ficha->>'house';
begin
  -- Serializa as reservas para impedir duas inscrições simultâneas na mesma vaga.
  perform pg_catalog.pg_advisory_xact_lock(823511);
  if p_ids is null or cardinality(p_ids)=0 or p_jid is null or not (p_jid = any(p_ids)) then
    return jsonb_build_object('ok',false,'message','Não foi possível identificar o jogador.');
  end if;
  if p_id is not null then
    select * into v_existing from public.characters where id=p_id for update;
    if not found or not (v_existing.player_ids && p_ids) then
      return jsonb_build_object('ok',false,'message','Inscrição não encontrada para este jogador.');
    end if;
    if v_existing.status <> 'correcao' then
      return jsonb_build_object('ok',false,'message','Essa inscrição não está aguardando correção.');
    end if;
    select array_agg(distinct v) into p_ids from unnest(v_existing.player_ids || p_ids) as v;
    v_id := p_id;
  else
    select last_id+1 into v_id from public.character_id_counter where singleton=true;
    if v_id > 999 then
      return jsonb_build_object('ok',false,'message','O limite de IDs foi atingido.');
    end if;
  end if;
  if exists (select 1 from public.characters where id<>v_id and blood=v_blood and player_ids && p_ids) then
    return jsonb_build_object('ok',false,'message','Você já possui uma inscrição ou personagem desse sangue.');
  end if;
  if exists (select 1 from public.characters where id<>v_id and name_key=p_ficha->>'name_key') then
    return jsonb_build_object('ok',false,'message','Esse nome de personagem já está reservado.');
  end if;
  if exists (select 1 from public.characters where id<>v_id and avatar_key=p_ficha->>'avatar_key') then
    return jsonb_build_object('ok',false,'message','Esse avatar já está reservado.');
  end if;
  if v_blood='prateado' and v_house='aleatoria' then
    if p_id is not null and v_existing.blood='prateado' then
      v_house := v_existing.house;
    else
      select h into v_house
      from unnest(array['Calore','Jacos','Merandus','Samos','Provos','Welle','Osanos','Laris','Rhambos','Haven','Viper','Arven']) as h
      where (select count(*) from public.characters c where c.id<>v_id and c.house=h)<3
      order by pg_catalog.random() limit 1;
      if v_house is null then
        return jsonb_build_object('ok',false,'message','Não há vagas disponíveis nas linhagens.');
      end if;
      v_drawn := true;
    end if;
  end if;
  if v_blood='vermelho' then
    v_roll := case when p_id is not null and v_existing.blood='vermelho' and v_existing.power_roll is not null
      then v_existing.power_roll else floor(pg_catalog.random()*100)::integer+1 end;
  end if;
  if v_blood='prateado' and (select count(*) from public.characters where id<>v_id and house=v_house)>=3 then
    return jsonb_build_object('ok',false,'message','Não há vagas disponíveis nessa linhagem.');
  end if;
  insert into public.characters (id,player_jid,player_ids,name,name_key,age,blood,house,avatar,avatar_key,personality,ambition,strength,intellect,charisma,agility,mastery,status,correction_reason,power_roll)
  values (v_id,p_jid,p_ids,p_ficha->>'name',p_ficha->>'name_key',(p_ficha->>'age')::integer,v_blood,v_house,p_ficha->>'avatar',p_ficha->>'avatar_key',p_ficha->>'personality',p_ficha->>'ambition',(p_ficha->>'strength')::integer,(p_ficha->>'intellect')::integer,(p_ficha->>'charisma')::integer,(p_ficha->>'agility')::integer,(p_ficha->>'mastery')::integer,'pendente',null,v_roll)
  on conflict (id) do update set player_jid=excluded.player_jid,player_ids=excluded.player_ids,name=excluded.name,name_key=excluded.name_key,age=excluded.age,blood=excluded.blood,house=excluded.house,avatar=excluded.avatar,avatar_key=excluded.avatar_key,personality=excluded.personality,ambition=excluded.ambition,strength=excluded.strength,intellect=excluded.intellect,charisma=excluded.charisma,agility=excluded.agility,mastery=excluded.mastery,power_roll=excluded.power_roll,status='pendente',correction_reason=null,updated_at=now();
  if p_id is null then
    update public.character_id_counter set last_id=v_id where singleton=true;
  end if;
  return jsonb_build_object('ok',true,'id',v_id,'house',v_house,'house_drawn',v_drawn,'power_roll',v_roll,
      'power_rarity',case when v_roll<=70 then 'comum' when v_roll<=95 then 'raro' when v_roll<=100 then 'lendário' end);
end;
$function$;

revoke execute on function public.submit_character(text[],text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.submit_character(text[],text,integer,jsonb) to service_role;

commit;
