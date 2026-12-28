# Oraculum

Bot em português para administrar RPGs textuais no WhatsApp. O Oraculum recebe fichas no grupo de Entrada, reserva nomes e avatares, organiza vagas por linhagem e envia as inscrições ao Conselho. A equipe aprova ou pede correções pelo próprio WhatsApp, e os jogadores podem consultar fichas e vagas.

A versão atual inclui as regras de um cenário com personagens prateados e vermelhos. O nome exibido nas boas-vindas é configurável. As regras e o catálogo de linhagens estão em `commands.js` e `supabase/schema.sql`.

## Instalação

Você precisa de Node.js 22 ou superior, um projeto Supabase dedicado e uma conta do WhatsApp para o bot. Use outra conta de WhatsApp para a pessoa responsável pela administração.

1. Clone este repositório e abra a pasta do projeto.
2. Em um projeto Supabase vazio, execute [supabase/schema.sql](supabase/schema.sql) uma vez no SQL Editor. O arquivo cria as tabelas e a função de inscrição usadas pelo bot.
3. Copie `.env.example` para `.env` e preencha as variáveis abaixo.
4. Execute `npm ci` para instalar as dependências e `npm start` para iniciar o bot.
5. No primeiro início, copie o código de pareamento exibido no terminal. Na conta do bot, abra **Aparelhos conectados**, escolha a opção de conectar com número de telefone e digite o código.

| Variável | Valor |
| --- | --- |
| `SUPABASE_URL` | URL do seu projeto Supabase. |
| `SUPABASE_KEY` | Chave de servidor do projeto, do tipo secret ou `service_role`. |
| `OWNER_NUMBER` | Número da pessoa que administra o RPG, com DDI e DDD, usando apenas dígitos. |
| `PHONE_NUMBER` | Número da conta do bot, com DDI e DDD, usando apenas dígitos. É usado para o primeiro pareamento. |
| `RPG_NAME` | Nome nas boas-vindas. Opcional. |
| `PORT` | Porta HTTP. O padrão local é `3000`. |

A integração com WhatsApp usa a biblioteca não oficial Baileys. A sessão do bot fica no Supabase. Mantenha a chave de servidor, o código de pareamento e o conteúdo da tabela `whatsapp_session` em ambiente privado.

Para hospedar em um serviço Node.js, configure as mesmas variáveis no painel do serviço, use `npm ci` no build e `npm start` no início. A rota `/` responde enquanto o servidor HTTP está ativo. Para confirmar a conexão com o WhatsApp, envie `!ping` no privado do bot.

## Primeiro uso

1. Adicione o bot aos grupos do RPG. Como responsável pelo RPG, envie `!adm grupo conselho` dentro do grupo Conselho e `!adm grupo entrada` dentro do grupo Entrada.
2. Use `!adm grupo servicos` para as consultas dos jogadores e `!adm grupo geral` para cadastrar grupos de conversa.
3. Na Entrada, envie `!iniciar` para receber o modelo. Envie `!criar` seguido da ficha preenchida. O bot envia a inscrição ao Conselho com um ID, por exemplo `#001`.
4. No Conselho, use `!adm aprovar #001` ou `!adm corrigir #001 [motivo]`. Para reenviar uma ficha corrigida, use `!criar #001` seguido da ficha completa na Entrada.
5. Na Entrada ou em Serviços, consulte `!vagas`, `!avatares`, `!prateados`, `!vermelhos`, `!casa [nome]` ou `!ficha #001`. No Conselho, envie `!adm ajuda` para listar os comandos administrativos.

## Contribuições

Se você administra um RPG e testou o Oraculum, abra uma issue contando quais etapas funcionaram e onde encontrou dificuldades. Para relatar um erro, informe a versão do Node.js, o comando usado e o resultado esperado. Use exemplos fictícios e retire dos logs qualquer número de telefone, ficha de jogador, chave ou código de pareamento.

Pull requests são bem-vindos. Para mudanças no fluxo de inscrição, descreva como você conferiu o envio, a aprovação e o reenvio de uma ficha corrigida.

## Licença

[MIT](LICENSE).
