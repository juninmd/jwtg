# jwtg

<p align="center">
  <img src="docs/readme/hero.png" alt="Banner ilustrativo do jwtg (mockup com dados fictícios)" width="100%">
</p>

**Assina um JWT a partir de um payload JSON e copia o token para a área de transferência.**

CLI global, sem servidor e sem rede: lê um arquivo `.json`, assina com HS256 e o segredo informado, imprime o token no terminal — pronto para colar em um teste de API.

[![npm version](https://img.shields.io/npm/v/jwtg.svg)](https://www.npmjs.com/package/jwtg)

## O que faz

- Lê um payload de um arquivo `.json` (ou usa `{}` quando nenhum arquivo é passado), aceitando UTF-8 (com ou sem BOM) e UTF-16LE/BE com BOM — o padrão do `Out-File` do PowerShell 5.1 é UTF-16LE.
- Assina com `jsonwebtoken` usando HS256, sem acrescentar `iat`.
- Imprime **somente o token** no stdout; o payload vai para o stderr e o segredo é mostrado só como `<redacted>` (ou `stubJWT (default)` quando nenhum segredo é passado).
- Copia o token para a área de transferência e avisa no stderr se o clipboard não estiver disponível, sem falhar o comando.
- Recusa caminho inexistente, diretório, extensão diferente de `.json` e JSON inválido, explicando o motivo e saindo com código `1`.

## Requisitos

- Node.js 20 ou superior (exigência do `clipboardy@5`, declarada em `engines`).
- Nenhuma variável de ambiente é lida.

## Instalação

```sh
npm i -g jwtg
```

O pacote registra o binário `jwtg` apontando para `index.js`.

## Uso

```sh
jwtg [secret] [payload.json] [--exp <tempo>]
jwtg --decode <token>   # ou -d: inspeciona um JWT sem verificar a assinatura
jwtg --help      # ou -h: mostra o uso
jwtg --version   # ou -v: mostra a versão
```

Os dois argumentos posicionais são opcionais:

| Argumento | Padrão | O que é |
|---|---|---|
| `secret` | `stubJWT` | String usada como chave HMAC. Qualquer string serve; string vazia cai no padrão. |
| `payload.json` | — | Caminho para um arquivo `.json`, ou `-` para ler o JSON do stdin. É resolvido com `path.resolve`, então caminhos relativos partem do diretório atual. A extensão é comparada sem diferenciar maiúsculas/minúsculas (`.json` ou `.JSON`). |

`--exp <tempo>` (ou `--exp=<tempo>`) pode vir em qualquer posição e grava o claim `exp` como agora + tempo: `90s`, `15m`, `2h` ou `7d`. Com valor negativo (`--exp -1h`) o token já sai expirado, útil para testar como a API responde. Se o JSON também tiver `exp`, vale o da linha de comando.

`--help`, `-h`, `--version`, `-v`, `--decode`/`-d` só são reconhecidos como **primeiro** argumento. Não há flags como `--secret` ou `--payload`: tirando o `--exp`, o primeiro argumento após o binário é sempre o segredo e o segundo é sempre o caminho. Argumentos extras além dos dois primeiros são ignorados.

### Inspecionar um token (`--decode`)

`jwtg --decode <token>` (ou `-d`) decodifica header e payload e mostra o status temporal dos claims `exp`, `nbf` e `iat`:

```sh
TOKEN=$(jwtg minha-chave ./payload.json 2>/dev/null)
jwtg --decode "$TOKEN"
echo "$TOKEN" | jwtg --decode -
```

Saída em texto (as cores ANSI aparecem quando o stdout é um terminal e são desligadas com `NO_COLOR=1`):

```text
Header
{
  "alg": "HS256",
  "typ": "JWT"
}

Payload
{
  "sub": "42",
  "role": "admin"
}

Claims
  no exp, nbf or iat claims

Status: NO TIME CLAIMS
Signature NOT verified (inspection only).
```

O comando **não valida a assinatura** — apenas lê os dados do token. Tokens malformados, vazios ou com header/payload que não sejam objetos JSON saem com código `1`; tokens expirados ou ainda não válidos são exibidos normalmente com `EXPIRED` ou `NOT YET VALID` no status. Passe `-` no lugar do token para lê-lo do stdin.

Sem argumentos, o comando assina `{}` com `stubJWT` e copia o token:

```sh
jwtg
```

## Exemplo

`payload.json`:

```json
{
  "sub": "42",
  "role": "admin"
}
```

```sh
jwtg minha-chave ./payload.json
```

Saída real (stdout e stderr):

```text
eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0MiIsInJvbGUiOiJhZG1pbiJ9.6wIISyXreNTBo10JY-HCDlPtGxFlmG_YHDiw9MPShB8
JSON: { sub: '42', role: 'admin' }
Secret: <redacted>
```

Só o token vai para o stdout; `JSON:` e `Secret:` vão para o stderr. Assim dá para usar direto em scripts:

```sh
TOKEN=$(jwtg minha-chave ./payload.json 2>/dev/null)
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000
```

Token que vale 15 minutos, e um já vencido para testar o erro da API:

```sh
jwtg minha-chave ./payload.json --exp 15m
jwtg minha-chave ./payload.json --exp -1h
```

Para não criar arquivo temporário, passe `-` e mande o JSON pelo stdin:

```sh
echo '{"sub":"42","role":"admin"}' | jwtg minha-chave -
```

O token acima decodifica para:

```json
{ "alg": "HS256", "typ": "JWT" }
```

```json
{ "sub": "42", "role": "admin" }
```

O payload é exatamente o conteúdo do arquivo: nenhum claim é acrescentado sem você pedir. Se precisa de `exp`, `nbf`, `aud` ou `iss`, inclua esses campos no próprio JSON.

## Como o token é montado

1. `process.argv` fornece `secretKey` e `path`; `--help`/`--version` encerram antes de qualquer carga de dependência.
2. Se `path` foi informado, ele é resolvido e validado: precisa existir, não ser diretório e ter extensão `.json` (maiúsculas/minúsculas ignoradas).
3. O arquivo é lido de forma síncrona e passado por `JSON.parse`.
4. `jsonwebtoken.sign(json, secretKey || 'stubJWT', { noTimestamp })` gera o token (`noTimestamp` só fica desligado quando o payload já traz `iat`).
5. O token é impresso no stdout; payload e segredo são impressos no stderr; por fim o token é gravado no clipboard com `clipboardy.write`. Se o clipboard não estiver disponível (por exemplo, Linux sem `xsel`/`xclip` ou sessão SSH), o CLI avisa no stderr e termina normalmente com o token já impresso.

O algoritmo não é configurável: `jsonwebtoken` usa HS256 por padrão e o código não passa `algorithm`.

## Saída e códigos de saída

| Código | Quando |
|---|---|
| `0` | Token gerado (mesmo que a cópia para o clipboard falhe e gere aviso), token decodificado com `--decode`, ou `--help`/`--version`. |
| `1` | Caminho inexistente, diretório, extensão diferente de `.json`, JSON inválido, `--exp` sem um tempo válido, payload que não seja objeto (array, `null`, string, número), ou `--decode` sem token / com JWT malformado. |

Mensagens de erro vão para o stderr, com o caminho absoluto na linha seguinte quando houver caminho:

```text
File not found.
Path: /caminho/absoluto/arquivo.json
```

```text
This is a folder; pass a .json file.
Path: /caminho/absoluto/diretorio
```

```text
The payload must be a .json file.
Path: /caminho/absoluto/arquivo.txt
```

```text
Invalid JSON: <mensagem do JSON.parse>
Path: /caminho/absoluto/arquivo.json
```

```text
Could not sign the token: <mensagem do jsonwebtoken>
```

> [!IMPORTANT]
> O `index.js` deste repositório define `process.exitCode = 1` nos erros, mas a tarball publicada no npm como `1.1.3` **não contém essas atribuições** e encerra com código `0` nos mesmos casos. Se você depende do código de saída em scripts, confira a versão instalada com `npm ls -g jwtg`.

## Segurança

- **O segredo vai para o histórico do shell, mas não é ecoado.** O CLI imprime `Secret: <redacted>` no stderr para o segredo não parar em logs; ao passar `minha-chave` na linha de comando, ela fica registrada no histórico e visível em listagens de processos. Para segredos reais, prefira um segredo descartável de ambiente de teste.
- **O clipboard é compartilhado com outros aplicativos.** Qualquer processo com acesso à área de transferência pode ler o token.
- **`stubJWT` não é segredo.** É apenas o valor padrão para gerar tokens de teste.
- **Nada sai da máquina.** O CLI não faz requisições HTTP; lê o arquivo local, assina e imprime.
- Não há validação de expiração, emissor ou audiência: o objetivo é gerar o token, não verificá-lo.

## Desenvolvimento

```sh
git clone https://github.com/juninmd/jwtg.git
cd jwtg
npm install
node index.js minha-chave ./payload.json
```

Dependências: `jsonwebtoken@^9.0.3` e `clipboardy@^5.3.2` (ESM-only, carregado sob demanda via `import()`). `jsonwebtoken` também é carregado sob demanda, depois do tratamento de `--help`/`--version` e da validação do arquivo. Consulte o `package.json` para os scripts disponíveis (por exemplo, `npm test` quando a suíte estiver presente).

## CI

| Workflow | Gatilho | O que roda |
|---|---|---|
| `validate.yml` | PR e push em `main`/`master` | Validação compartilhada de `juninmd/base-actions` |
| `sast.yml` | push em `main`/`master`, manual | SAST compartilhado com `fail-semgrep: false` |
| `security.yml` | push em `main`/`master` | Varredura de segurança compartilhada (job `gitleaks`) |
| `release-drafter.yml` | push em `main`/`master`, PRs | Atualização do rascunho de release |
| `comments-scan.yml` | issues, PRs, reviews, comentários, semanal e manual | Varredura de segredos em issues/PRs/comentários com `reusable-comments-scan.yml` |

## Imagens

> [!NOTE]
> **Mockups ilustrativos.** As telas abaixo foram geradas em HTML com dados fictícios (Playwright) e não são capturas de uma instalação real.

<p align="center">
  <img src="docs/readme/session.png" alt="Assinatura local, sem servidor — mockup ilustrativo com dados fictícios" width="100%">
  <br>
  <sub>Assinatura local, sem servidor — dados fictícios.</sub>
</p>

## Limitações

- **Sem `iat`.** O token não carrega data de emissão; APIs que exigem `iat` precisam recebê-lo no payload.
- **Sem expiração automática.** `exp` só existe com `--exp` ou se estiver no JSON de entrada.
- **Somente HS256.** Não há opção de algoritmo ou de chave assimétrica.
- **Poucas flags.** Só `--exp`, além de `--help`/`-h`, `--version`/`-v` e `--decode`/`-d` no primeiro argumento; não há `--secret`/`--payload` nem argumentos nomeados.
- **`--decode` não verifica assinatura.** Ele apenas inspeciona header, payload e claims temporais; para validar um token use uma biblioteca JWT com a chave.
- **Divergência entre repositório e npm.** A versão publicada (`1.1.3`) não tem o `process.exitCode` presente no `master`; o código de saída em erro é diferente conforme a origem da instalação.

## Licença

MIT, conforme declarado no `package.json`.
