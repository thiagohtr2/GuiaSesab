# GuiaSesab

Geração e acompanhamento das guias de serviços médicos da SESAB. O calendário conhecido pela equipe e o preenchimento do formulário oficial foram preservados. O novo portal adiciona autenticação, unidades, acompanhamento mensal e impressão dos anexos recebidos.

Credenciamento nº 001/2024 · Portaria nº 921/2024.

## Telas

- `index.html`: gerador público; clique repetido alterna SD, SN, SD+SN e vazio. As outras categorias mantêm 4M, 4T, 6M e 6T. A conta conectada é preenchida automaticamente e a emissão fica vinculada ao mês/unidade.

O PDF é baixado como `MM-AAAA_Guia_Hospital_NomeCompleto.pdf` (`nomeArq`, em `index.html`). O mês vem primeiro para os arquivos se ordenarem sozinhos na pasta de quem recebe; hospital e nome são truncados em 48 e 60 caracteres.

### Tela fixa

Nenhuma página rola: `html` e `body` ficam presos em `100dvh` e a rolagem vive dentro da área de conteúdo de cada tela. No celular a navegação vira barra inferior fixa, a ação de gerar sobe para a barra superior, os indicadores do dashboard dão lugar aos chips (que trazem os mesmos números e ainda filtram) e só a lista da equipe rola, por dentro da própria caixa. Cada área mantém `overflow:auto` como válvula de segurança, para que nada fique inalcançável em telas muito baixas.

Ao mexer no layout, verifique com um gesto real (`mouse.wheel`), não com `scrollHeight`: `overflow:hidden` bloqueia o usuário mas permite rolagem programática, então as duas medidas discordam.
- `portal.html`: entrar/cadastrar/recuperar senha. O cadastro pede nome completo, **CPF**, **CREMEB**, **especialidade** e **RQE (opcional)**, guardados no Identity e transformados em perfil no primeiro acesso, para que o gerador já abra preenchido; **Dashboard** da unidade; minha guia; minha conta; administração por papel.

### Linguagem da interface

A equipe inclui pessoas que usam o site uma vez por mês, às pressas. Por isso:

- no calendário, o dia marcado diz o turno por extenso ("dia", "noite", "dia+noite", "4h manhã"), via CSS sobre `.day[data-t]` — os códigos SD/SN/4M seguem intactos no motor do PDF;
- a legenda das cores fica **acima** do calendário, à vista enquanto se marca;
- a tela da guia pronta mostra "Guia de dezembro · 2 páginas"; o nome técnico do arquivo fica no `title`;
- as abas são "Minha equipe", "Minha guia", "Minha conta" e "Gerenciar equipe" — sem "dashboard" nem "administração";
- os avisos do painel cabem em uma linha no celular, sem reticências: texto cortado é pior que texto nenhum;
- mensagem de erro traz o caminho junto, como botão ("Tentar de novo", "Entrar com esta conta", "Recuperar minha senha").

### Acesso ao gerador

Gerar guia exige conta: `assets/generator-bridge.js` confirma a sessão em `/api/auth/me` e, sem ela, mostra a trava (`#gate` em `index.html`) no lugar do gerador — o conteúdo só aparece com a classe `ready` no `body`, então nada pisca antes da checagem.

### Login por CPF

O campo de entrada aceita e-mail ou CPF. O CPF vira e-mail **antes** de autenticar, por `public.gs_email_for_cpf` (consulta direta ao pool, fora da transação com ator, porque ainda não há usuário). Os dois verificadores são conferidos no cliente e no servidor, e guardamos só os 11 dígitos, com índice único.

CPF inexistente e senha errada devolvem a **mesma** mensagem (`E-mail, CPF ou senha incorretos.`): sem isso, o formulário viraria uma forma de descobrir quais CPFs estão cadastrados. Ao mexer nessa parte, mantenha as mensagens idênticas — `tests/cpf.test.mjs` cobre isso.

## Unidades, equipe e convite

Uma pessoa participa de **várias unidades** (tabela `gs_memberships`), e o papel de administrador é **por unidade** — `gs_profiles.role` guarda apenas o alcance global (`master`). A coluna `gs_profiles.unit_id` foi removida na migração `202612160004`: autorizar por ela de novo quebraria o vínculo múltiplo.

- Qualquer conta com cadastro completo cria uma unidade em **Minha conta** e vira a administradora dela.
- Cada unidade tem um **link de convite** (`portal.html?convite=<32 hex>`), guardado em `gs_unit_invites`, uma tabela à parte porque qualquer conta autenticada lê `gs_units`. Quem se cadastra pelo link entra direto na unidade, sem aprovação; `gs_reset_invite` troca o código e derruba o link anterior.
- `auth/invite` é a única rota pré-autenticação além de login/cadastro: devolve só o nome da unidade, para a tela de cadastro dizer onde a pessoa vai entrar.
- A administração da unidade promove, rebaixa e remove membros. A unidade nunca fica sem administrador, e ninguém se remove da unidade que administra.
- No gerador, quem tem mais de uma unidade escolhe em uma lista; a escolha fica no `localStorage` e define a unidade da guia.

## Três destinos da guia gerada

No passo "Guia" há **Salvar** (compartilhamento do celular), **Baixar** (download direto) e **Enviar ao portal**, que é a ação destacada para quem está conectado a uma unidade.

Enviar ao portal guarda a **via ainda sem assinatura** (`gs_uploads.kind='gerada'`, apontada por `gs_guides.generated_upload_id`) e leva de volta ao dashboard. Ela não é o anexo assinado: não preenche `uploaded_at`, não reinicia impressão nem envio, e o estágio da pessoa passa a dizer "no portal, falta a assinatura". A administração abre e imprime essa via para colher a assinatura — imprimir aqui não cria lote, porque ainda não é documento entregue. Gerar a guia de novo troca a revisão e descarta a via guardada.

## Dashboard

Mostra sempre **todos os médicos vinculados à unidade** no mês escolhido (‹ › para trocar de mês). Cada pessoa alterna entre as unidades de que participa; a conta master, entre todas.

- Colunas: médico (CRM/RQE), situação, datas de emissão, entrega (PDF assinado anexado), impressão e envio, folhas e ação.
- Situações: **Pendente** (com dias até o prazo), **Em atraso** (prazo vencido sem guia assinada), **Esperando impressão**, **Impressa** (falta confirmar envio) e **Concluída**. Entregas fora do prazo ficam marcadas com os dias de atraso.
- Prazo: último dia do mês de referência, até 23h59 de Salvador, salvo outra data definida pela administração.
- Indicadores, filtros por situação com contagem, busca por nome ou CRM e aviso de guias do mês anterior ainda sem entrega.
- Administração da unidade: **Imprimir** cada guia (só as folhas oficiais, sem o relatório), **Marcar como impressa**, **Confirmar envio** e **Reimprimir**.
- **Modo painel**: tela cheia para o computador do hospital (`portal.html?painel=1`), atualização automática a cada minuto.
- Um médico só é cobrado nos meses cujo prazo é posterior ao seu cadastro.

## Prévia local sem Netlify

`npm run preview` sobe o portal em `http://localhost:8888/portal.html` com dados fictícios, usando o mesmo serviço da API sobre PostgreSQL em WASM. Troque de conta em `/__preview/as?u=1` (master), `u=2` (admin) e `u=3+` (médicos).
- `admin.html`: entrada antiga, redireciona à administração do portal.
- `assets/`: estilos responsivos, cliente da API, integração do gerador e consolidação de PDFs.
- `netlify/database/migrations/202611130001_portal.sql`: esquema PostgreSQL, regras de negócio, RLS adicional e trilha de eventos. Aplicado automaticamente pelo Netlify em cada deploy.
- `netlify/functions/api.mjs` e `server/portal-service.mjs`: API autenticada de dados/arquivos; Netlify Database, Identity e Blobs.
- `docs/ATIVACAO.md`: implantação, bootstrap seguro do master, limites e homologação.

## Fluxo

Médico gera a guia → assina **o arquivo completo** pelo gov.br → anexa o original → admin confere assinatura e prepara cópia consolidada → imprime e confirma impressão → entrega e confirma envio. O portal registra o recebimento do anexo; não valida criptograficamente a assinatura nem transmite o arquivo à SESAB.

O painel mostra apenas as unidades de que a conta participa (o master vê todas). PDFs e informações de conta são restritos ao titular, à administração daquela unidade e ao master. As permissões são verificadas no PostgreSQL, não apenas na interface. Quem administra uma unidade gerencia só a equipe dela. Não existe impersonação.

Cada original é preservado, sem regravação, com SHA-256 e caminho imutável. O consolidado contém apenas as primeiras N folhas oficiais de cada PDF, sendo N o número de semanas registrado na geração. Exclui todas as páginas seguintes de relatório. A cópia consolidada **não conserva a validade digital das assinaturas dos originais**. O original deve manter a ordem das páginas do arquivo gerado.

## Formulário oficial preservado

`base/Guia_Limpa.pdf` é a referência original, embutida em base64 no `index.html`. O gerador escreve sobre esse PDF; não recria nem apaga o formulário. `montarPdf`, `relatorio`, coordenadas e lógica do calendário não foram reescritos. Os testes verificam os hashes do motor e do calendário em relação ao commit original `8a561f5` e geram PDFs reais.

Se a SESAB alterar o formulário, substitua a base, remeça coordenadas e atualize o base64. Não ajuste o documento por aproximação visual.

## Banco e autenticação

**Netlify Database + Netlify Identity + Netlify Blobs.** Não há dependência ativa do Supabase. As migrações em `db/001` e `db/002` documentam apenas o backend anterior e não são aplicadas no banco Netlify.

A API `/api/*` valida a identidade no servidor pelo SDK oficial, checa origem contra CSRF, restringe as leituras por titular/unidade/papel e expõe somente operações de negócio fixas. A conexão PostgreSQL e as credenciais de Blobs não chegam ao browser. O ator é definido pelo servidor, em transação, na mesma conexão usada pelas consultas.

A primeira conta master é definida por UUID previamente conferido no Netlify Identity e configurado em `GUIASESAB_MASTER_USER_ID` no escopo Functions. Não existe autopromoção pelo cadastro nem promoção do primeiro usuário. Consulte [o roteiro de ativação](docs/ATIVACAO.md).

O banco é habilitado manualmente no painel do Netlify. A partir daí, cada deploy aplica automaticamente as migrações de `netlify/database/migrations/` antes de publicar; uma falha bloqueia a publicação e mantém o site anterior. `npm run db:migrate` fica só como contingência. Habilite o banco e Identity no projeto correto, configure os e-mails e homologue o deploy antes de liberar para a equipe. O frontend público continua gerando PDFs quando o backend estiver indisponível, com aviso quando o acompanhamento não puder ser registrado.

## Desenvolvimento e publicação

O frontend é HTML/CSS/JavaScript nativo; a única biblioteca de navegador é `pdf-lib` 1.17.1, pelo cdnjs. As Functions usam os SDKs oficiais `@netlify/identity` e `@netlify/blobs`, com o driver PostgreSQL `pg`, além de pdf-lib para verificar os anexos. Não há framework nem bundler.

```sh
npm ci
npm test
npm run build
```

A etapa de build apenas copia os arquivos públicos para `dist/` com Node.js nativo. O Netlify usa esse diretório; testes, SQL, documentação e dependências ficam fora da publicação. As Functions são empacotadas separadamente pelo Netlify. Publique a partir do repositório/CLI com build e funções; somente enviar `dist/` não instala o backend.

Os testes usam PostgreSQL em WASM (PGlite) e o serviço de API com identidade/Blobs simulados e o formulário PDF real. Cobrem permissões, isolamento de unidades, substituição de anexo, lotes desatualizados, datas, proibição de autopromoção, CSRF, callbacks, transporte em partes e exclusão dos relatórios. Homologue também no Netlify real antes de liberar para a equipe.
