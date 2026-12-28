# Publicação npm pelo fluxo consolidado de Staged Publishing da MathJSLab

Você deverá conduzir o release do projeto atual usando o processo de Staged
Publishing já consolidado na MathJSLab.

Este prompt descreve o procedimento. Antes de escrever no registro, identifique
o pacote, a versão e a dist-tag pretendidos e confira a autorização existente
na conversa. Não publique uma versão diferente da autorizada.

## Processo consolidado

O fluxo separa:

1. Preparação local: versão, notas, dependências, geração, build, testes e
   documentação.
2. Preservação de um tarball e de um recibo de integridade.
3. Envio desse tarball ao staging do npm com token Stage Only.
4. Aprovação humana no site do npm, com 2FA.
5. Verificação pública da versão, integridade e dist-tag.
6. Conclusão apenas das operações posteriores efetivamente autorizadas.

O envio ao staging ainda não torna a versão publicamente disponível. A
aprovação no site do npm efetivamente publica o pacote.

## Referência e inspeção inicial

A implementação de referência está em:

`H:\workarea\mathjslab-project\mathjslab-repositories\mathjslab`

Examine principalmente:

- `package.json`
- `script/npm-release.mjs`
- `script/npm-stage-session.ps1`
- `script/npm-stage-run.ps1`
- `doc/npm-publishing.md`
- `doc/first-staged-release-2.11.0.md`
- Os testes em `test/release/`

O primeiro release real desse fluxo foi `mathjslab@2.11.0`. A aprovação ocorreu
no DESKTOP-01 e a verificação confirmou os hashes do tarball, `latest=2.11.0` e
a preservação de `beta=1.7.0-b1`.

Não presuma que outros projetos possuem scripts idênticos. Leia os scripts do
projeto atual e seus auxiliares antes de executá-los. Se a implementação ainda
não existir, apresente diagnóstico e plano de adaptação antes de modificar o
processo.

Confira também a documentação oficial atual:

- https://docs.npmjs.com/staged-publishing/
- https://docs.npmjs.com/cli/v12/commands/npm-stage/
- https://docs.npmjs.com/accessing-npm-using-2fa/

Verifique versões suportadas de Node.js/npm, sintaxe e lifecycle scripts.

## Ambiente e credencial

O envio normalmente parte da VM-01, Windows, PowerShell 7, terminal do VSCode.

A aprovação ocorre no Chrome do DESKTOP-01, Debian, acessado por RDP. Nesse
ambiente, passkey e PIN já funcionaram para autenticação e aprovação no npm.
Conta mantenedora: `sergiolindau`.

Na VM-01, a credencial Stage Only fica protegida por Windows DPAPI em:

`%LOCALAPPDATA%\MathJSLab\npm-stage\token.clixml`

A configuração separada fica em:

`%USERPROFILE%\.npmrc-stage`

Ela referencia a variável, sem conter o token literal:

```ini
registry=https://registry.npmjs.org/
//registry.npmjs.org/:_authToken=${NPM_TOKEN}
```

O adaptador Windows carrega a credencial automaticamente nos comandos de
registro. Não é necessário colar o token a cada sessão.

Verifique se o token contempla o pacote atual. Não presuma que ele autoriza
todos os pacotes da organização.

Não solicite tokens, senhas, OTPs ou códigos de recuperação pelo chat. Não
imprima credenciais nem leia o arquivo protegido para exibir seu conteúdo.
Preserve o `.npmrc`, o token antigo e as configurações de segurança existentes.

Se o ambiente de execução não conseguir acessar a credencial protegida, forneça
o comando para o mantenedor executar na VM-01; não peça que ele envie o
segredo.

## Preparação local

Confira:

- Estado do Git e alterações pendentes.
- Nome e versão do pacote.
- Versão do lockfile, quando existente.
- Notas de release em `CHANGES.md`.
- Scripts de build, testes, documentação e publicação.
- Lifecycle hooks e operações que pressupõem publicação concluída.
- Registry, dist-tag pretendida e possíveis conflitos de versão.

Atualize as notas antes do empacotamento. Não descreva como publicada uma
versão ainda pendente.

Na implementação consolidada:

```powershell
npm run release:prepare
```

Esse comando prepara e valida localmente e preserva o pacote, sem enviá-lo ao
staging.

O resultado normalmente fica em:

```text
test-results/npm-release/<pacote>-<versão>/<pacote>-<versão>.tgz
test-results/npm-release/<pacote>-<versão>/release.json
```

O recibo contém versão, registry, filename, dist-tag, SHA-512 e SHA-1.

Revise o diff e os resultados. Não considere testes anteriores à atualização de
dependências como validação das dependências novas. Relate falhas e retomadas
com precisão.

Se o tarball já estiver preparado e aceito, preserve-o. Não repita a preparação
sem necessidade.

## Envio e aprovação

### Terminal interativo do mantenedor

Na raiz do projeto, na VM-01:

```powershell
npm run release:resume
```

O comando reconcilia o estado do registro, envia o artefato preservado quando
apropriado e pausa para aprovação humana.

Para uma preparação nova, quando todas as fases estiverem autorizadas, o
comando principal existente pode ser:

```powershell
npm run do:all
```

Ele combina preparação e retomada. Não o execute depois de já preparar o
artefato apenas para enviá-lo: nessa situação, use `release:resume`.

### Execução pelo assistente sem terminal interativo

`release:resume` exige terminal interativo. Para conduzir as fases por
ferramentas não interativas, use os scripts separados, quando autorizados:

```powershell
npm run release:stage
```

Depois do envio, informe pacote, versão, dist-tag e identificador da
solicitação. Aguarde a aprovação humana antes da conclusão:

```powershell
npm run release:complete
```

Não use diretamente `npm publish`. Prefira os scripts do projeto, que preservam
o artefato e aplicam as verificações.

### Aprovação no DESKTOP-01

Oriente o mantenedor a:

1. Abrir o Chrome na sessão do DESKTOP-01 e entrar no npm como `sergiolindau`.
2. Abrir **Staged Packages** nas configurações da conta.
3. Selecionar exatamente o pacote e a versão pretendidos.
4. Conferir dist-tag, publicador, identificador disponível e SHASUM contra o
   recibo local.
5. Aguardar a validação do npm e clicar em **Approve**.
6. Completar o desafio de 2FA com a passkey/PIN.
7. Aguardar a confirmação de sucesso.

Explique claramente: **aprovar publica a versão no registro npm**.

No fluxo interativo, após o sucesso no site, o mantenedor volta à VM-01 e
pressiona ENTER. Esse ENTER apenas solicita a verificação do registro; ele não
aprova a publicação.

## Verificação final

Confirme no registro público:

- Nome e versão exatos.
- SHA-512 e SHA-1 correspondentes ao tarball preservado.
- Dist-tag pretendida apontando para a versão.
- Preservação das demais dist-tags relevantes.

Um retorno bem-sucedido do envio ao staging não comprova publicação. Não
conclua o release enquanto a verificação pública não passar.

Se o navegador já confirmou a publicação e o terminal foi interrompido, use
`release:complete` para verificar, sem reenviar o pacote.

Registre a conclusão na documentação com horários, hashes e dist-tags
verificados. Preserve o artefato publicado e o recibo.

## Falhas e limites

- Não reconstrua nem substitua um artefato já enviado.
- Após falha ou resultado incerto de envio, consulte o estado existente antes
  de tentar novamente.
- Não use `--retry` automaticamente.
- Não remova o marcador de tentativa para forçar reenvio.
- Não altere dist-tags para esconder divergências.
- Não introduza polling contínuo.
- Nunca automatize a aprovação humana ou contorne 2FA.
- Não use OIDC, Trusted Publishing nem transfira a publicação para CI/CD.
- Git permanece separado: não faça commit, push, tags ou releases no GitHub sem
  autorização específica.
- Não revogue tokens nem altere segurança da conta como parte rotineira do
  release.

Se a autorização para uma fase já estiver explícita na conversa, prossiga
dentro desse escopo sem pedir confirmações repetidas. A aprovação humana
protegida por 2FA permanece obrigatória.
