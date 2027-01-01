# CloudMediaSaver
Sincroniza pastas do Android com o OneDrive (pasta `CloudMediaSaver`).

Configuração: no registro da Microsoft, adicione o URI `cloudmediasaver://auth` (plataforma móvel e desktop) e crie no GitHub a variável `ID_DO_APLICATIVO_MICROSOFT`.
O workflow manual Gerar APK / AAB Android gera o instalador.

Versões: 0.4.1, 0.4.2 … 0.4.99, depois 0.5.0.

## Áudio das fotos em movimento Samsung

Quando o AAC comprimido fica mais longo que o original, o aplicativo verifica o fim do áudio em todos os canais. Só retira da reprodução blocos finais cuja duração e silêncio tenham sido confirmados. O histórico mostra quantos blocos foram corrigidos. Se houver som no trecho excedente ou dúvida sobre o sincronismo, o backup preserva o original. Na nova tentativa, a cópia já enviada fica intacta se a validação falhar.

## Validação e publicação

O workflow `deploy.yml` executa as verificações do projeto, os testes Android e a compilação debug. Em caso de falha, consulte o resumo da execução no GitHub Actions. A publicação no GitHub Pages depende do sucesso da validação na branch principal. O APK debug fica fora da publicação.

## Nova tentativa de compressão

No **Histórico → Detalhes**, use **Tentar comprimir novamente** na execução que enviou originais por segurança. O botão também reconhece registros da v0.4.28 com a decisão e o hash do envio. Mantenha a pasta ativa, o mesmo perfil de movimento e a qualidade de fotos daquela pasta. O card da pasta e o editor mostram a regra efetiva para fotos, vídeos e fotos em movimento.

A confirmação autoriza substituir no OneDrive somente os originais correspondentes por cópias menores com movimento. A tentativa manual roda em segundo plano. Ela confere o registro local, o hash do arquivo do celular, o identificador e a versão remota, além do hash remoto quando disponível. A substituição usa a versão confirmada como condição na criação da sessão de envio. Alterações de arquivo, perfil ou destino podem impedir a tentativa. O original no celular é mantido. Uma nova falha de conversão não reenvia o mesmo original. Os backups normais continuam usando o índice.

Na cópia temporária para o codificador, o app remove a espera inicial da faixa de áudio Samsung, sem mudar a posição dos dados de mídia. Após medir o atraso do AAC, restaura a espera da gravação. O histórico registra a etapa e os valores esperados e encontrados nas divergências de duração, quantidade de quadros e outros testes de integridade. A proteção continua ativa se a estrutura não for reconhecida.

O resumo separa fotos comprimidas com movimento, originais mantidos por segurança, erros de envio ou leitura e espaço economizado. A economia é a diferença entre o tamanho local e o enviado. Uma cópia já existente que não foi reenviada não soma nova economia.

## Fotos em movimento Samsung

Em **Menu → Sincronização e conflitos → Fotos com movimento, HDR e retrato**, escolha **Comprimir preservando o movimento**, selecione a qualidade e salve. O perfil inicial é **Equilibrado**. A instalação continua usando a regra anterior até você mudar a opção. A qualidade de fotos da pasta precisa permitir compressão. O perfil de vídeos avulsos é independente.

| Perfil | JPEG | Vídeo HEVC até | Taxa alvo | Áudio AAC |
|---|---:|---:|---:|---:|
| Alta qualidade | 95% | 1080p | 7 Mbps | 128 kbps |
| Equilibrado | 90% | 1080p | 4 Mbps | 96 kbps |
| Otimizado | 88% | 720p | 2,5 Mbps | 96 kbps |
| Econômico | 85% | 720p | 1,5 Mbps | 64 kbps |

A imagem mantém suas dimensões. Se o JPEG ficar maior, a imagem original é reutilizada. O Android codifica o vídeo e o áudio com Media3. As taxas reais dependem do aparelho. A rotina confere as faixas, a duração, a quantidade de quadros e o alinhamento do áudio antes de reconstruir o XMP e o índice Samsung SEF. O histórico indica a decisão.

O suporte inicial cobre JPEG Samsung de até 26 MP com um clipe MP4 de até 32 MiB na estrutura reconhecida. Fotos especiais incompatíveis, ausência de suporte ao codec, sincronismo inconclusivo e falhas de reconstrução levam ao envio do original. Nesta opção o original de uma foto especial permanece no celular mesmo em pastas com **Enviar e excluir**. As regras de conflito com cópias existentes continuam valendo.

Para verificar o resultado, use uma pasta de teste com destino vazio. Fotografe uma palma visível e audível com o movimento ativado. Confira o perfil no histórico, baixe o arquivo do OneDrive e reproduza o movimento na Galeria Samsung. Compare o instante da palma com o original. Repita em segundo plano.

## 0.4.27 (build 31)

### Quando a conexão cai

O backup manual funciona em segundo plano mesmo com o automático desligado. O automático em segundo plano requer a opção correspondente no Menu. A perda da rede permitida deixa a execução pendente no WorkManager. O Android decide quando iniciar a próxima tentativa após recuperar a conexão. Não é preciso abrir a interface. Uma pausa feita pelo usuário exige Continuar. Cancelar encerra o lote. Forçar parada nas configurações do Android pode exigir reabrir o aplicativo.

A notificação de espera usa uma identificação separada da notificação do serviço. Expanda para ver quantos itens foram conferidos, enviados, ignorados e quantos faltam. Os ignorados incluem itens já conhecidos pelo índice. O app pode reler a lista local para detectar mudanças. Arquivos concluídos são reconhecidos por conta, pasta, destino, versão local, perfil e regra. Itens alterados, pendências de exclusão e sessões de upload incompletas passam por nova verificação. A posição de upload continua sendo confirmada pelo OneDrive.

### Como conferir no aparelho

1. Use uma pasta de teste em Envio apenas e inicie um backup manual com o automático desligado.
2. Minimize o app e ative o modo avião durante a conferência. Desligue também o Wi-Fi caso permaneça conectado.
3. Confira Aguardando conexão e os contadores. Volte à rede permitida sem abrir o aplicativo. Aguarde o Android liberar a tarefa.
4. Com os mesmos arquivos e configurações, confira se o progresso começa no ponto salvo. Verifique também Pausar, Continuar e Cancelar separadamente.
5. Repita com um vídeo grande para verificar a retomada dos blocos. Uma sessão expirada pode exigir o reinício daquele arquivo.

Os testes de fila em scripts/batch.mjs reproduzem 55 de 135 itens, mudanças e inversão da ordem. Os testes Robolectric em tests/NetworkTest.java e tests/CatalogTest.java verificam a notificação e a reabertura do banco. Eles não medem as restrições de bateria de um aparelho real.

Ao atualizar o repositório, mantenha deploy.yml e android.yml. Remova check-debug.yml se ainda existir na árvore anterior.

## 0.4.26 (build 30)

### Proteção dos originais

Em Menu → Sincronização e conflitos, configure Fotos com movimento, HDR e retrato. A regra vale para backups manuais e automáticos, com ou sem a tela aberta. A detecção procura XMP, MPF, dados posteriores ao fim da primeira imagem e metadados incertos. Pode classificar um JPEG comum como especial, por exemplo se contiver informações privadas do fabricante. Não se deduz o modo da câmera apenas pela aparência da imagem.

- **Enviar o original** é o padrão. Em uma pasta com Enviar e excluir, a cópia integral verificada permite remover o original local.
- **Comprimir preservando o movimento** usa o perfil de movimento nos JPEGs Samsung compatíveis e mantém o original no celular.
- **Comprimir e manter o original no celular** permite reduzir o JPEG e preserva o arquivo no dispositivo, inclusive se não houver redução.
- **Comprimir e permitir a exclusão** exige confirmação do risco de perda permanente. Movimento, HDR, profundidade, metadados ou resolução podem faltar na cópia.
- **Excluir após enviar versão comprimida** começa desativado e exige confirmação separada para demais fotos e vídeos.

O perfil Original não força compressão. Arquivos de imagem de outros formatos seguem sem recompressão. Envio apenas nunca apaga o arquivo. A primeira revisão de JPEGs antigos pode reler arquivos para verificar a presença de conteúdo auxiliar. O histórico registra resultados e decisões. Itens já confirmados e ignorados pelo índice entram na contagem de ignorados.

### Retomada e agendamento

O backup manual independe do automático. O automático começa desligado. Ative o agendamento e a execução em segundo plano para usar o WorkManager. A rede escolhida vale para ambos. Com o app aberto e sem o agendamento em segundo plano, o temporizador recomeça ao voltar à tela. O Android controla os horários e pode adiar tarefas. Forçar parada pode exigir nova abertura.

Cada sessão válida é conferida com o OneDrive antes de reenviar dados. O app revalida localmente os blocos lidos e retoma no primeiro intervalo faltante. Sessão expirada, nova versão local, mudança de perfil ou perda de cache podem exigir nova conversão ou reinício daquele arquivo.

O recibo guarda a intenção de excluir antes da remoção. Se houver interrupção, a próxima execução verifica o arquivo ainda presente na pasta ativa, a conta, o destino, a política vigente, tamanho e data locais e uma nova consulta ao OneDrive. Só SHA-256 ou SHA-1 do conteúdo enviado permitem excluir. Tamanho, eTag ou QuickXorHash sozinhos são insuficientes. Sem prova compatível, o original fica no celular. Não se cria autorização retroativa a partir de recibos antigos.

### Armazenamento e galeria

O banco privado é atualizado sem recriar a fila. Os dois índices e o histórico são migrados com transação, comparação e releitura antes de remover cada chave antiga. Dados de contas e pastas continuam disponíveis. O token de renovação é cifrado com AES-GCM usando chave do Android Keystore vinculada ao app e identificação da conta como dado autenticado. A migração confere a decifragem antes de substituir o campo anterior.

O histórico guarda até 50 execuções, com orçamento de aproximadamente 8 milhões de caracteres, incluindo até cerca de 1 milhão para prévias. A galeria mantém até 256 miniaturas de até 128 Ki caracteres cada. A tela Fotos mostra o catálogo salvo, atualiza cada pasta em segundo plano e altera apenas os registros diferentes. A rolagem carrega grupos de 90 mídias. O catálogo permanece após o backup.

### Validação reproduzível

Use Node 22, Java 21 e Android SDK 35. Execute em uma cópia limpa do projeto.

```sh
npm ci
npm run check
npm install --no-save --package-lock=false @capacitor/android@7 @capacitor/cli@7
npx cap add android
node scripts/android.mjs --tests
npx cap sync android
cd android
./gradlew :app:assembleDebug :app:testDebugUnitTest
```

O workflow unificado deploy.yml valida cada push. A publicação do site na main depende dos testes e da compilação debug. O APK debug não é publicado. O teste CatalogTest usa Robolectric com API 35, uma pasta simulada de 5.000 JPEGs, cinco rodadas e comparação das listas completas. A referência reproduz a travessia antiga, sem contar a verificação de permissão na raiz. As medições abrangem a listagem, sem renderização, rede ou latência física de armazenamento. O teste também verifica a migração da fila, gravação acima de 2 MB, reversão após erro e atualização do catálogo. O script opcional python3 scripts/benchmark_catalog.py mede um modelo SQLite separado.

Antes de usar Enviar e excluir com mídias únicas, valide em pasta de teste com cópias descartáveis, uma foto com movimento, uma foto comum e um vídeo. Confira o download do OneDrive, o áudio e os metadados. Teste a interrupção e a alteração da regra de exclusão antes de retomar.

## Histórico das versões anteriores

As notas abaixo descrevem a versão indicada em cada seção. As regras atuais estão acima.

## 0.4.25 (build 29)

No Android, Fazer backup agora e a sincronização manual de uma pasta usam o WorkManager mesmo com o backup automático desligado. Conceda as permissões de mídia e notificações. O envio respeita a rede escolhida e independe do horário e das condições de carregamento do automático. Acompanhe o progresso na notificação. Se um conflito exigir uma decisão, abra o aplicativo. A pausa manual permanece salva até você continuar ou cancelar.

O app grava a sessão no banco privado e consulta o OneDrive antes de retomar. Ele confere o conteúdo local e reutiliza o vídeo comprimido enquanto a cópia estiver disponível no cache. Uma sessão expirada exige reiniciar o envio daquele arquivo. Alterações no arquivo, na qualidade ou no destino podem invalidar a retomada. Se o Android limpar o cache, o vídeo pode precisar de nova compressão. A atualização do banco mantém os registros anteriores.

### Teste no aparelho

1. Desative o automático e inicie um backup manual com um vídeo grande no perfil Original.
2. Volte à tela inicial e acompanhe a notificação. Depois do primeiro bloco de 5 MiB, interrompa e restabeleça a rede permitida.
3. Confira a retomada e o arquivo no OneDrive. Se as tentativas acabarem, toque em Fazer backup agora. Verifique também Pausar e Continuar ao reabrir o aplicativo.

O Android controla quando executar a tarefa. Forçar parada nas configurações pode exigir abrir o app novamente.

## 0.4.24 (build 28)

Em Menu → Sincronização e conflitos, habilite Backup automático e Executar em segundo plano. A opção em segundo plano começa desligada, inclusive em instalações atualizadas. Conceda as permissões de mídia, localização das mídias e notificações. Com o canal de progresso bloqueado, as execuções em segundo plano ficam suspensas. O modo manual continua disponível.

- Intervalos de 15 ou 30 minutos e 1, 3, 6, 12 ou 24 horas. O primeiro backup agendado aguarda pelo menos um intervalo. O Android decide o momento da execução de acordo com cotas e restrições de energia. Abertura e retorno ao app não disparam o trabalho. Uma parada forçada pode exigir reabrir o aplicativo.
- Configurações de Wi-Fi, rede móvel ou ambas, somente carregando, bateria mínima e faixa horária local, inclusive atravessando a meia-noite. A rede vale para todos os modos. O manual ignora horário e bateria. No modo em primeiro plano, o relógio reinicia ao voltar ao aplicativo.
- Expanda a notificação do Android para ver arquivo, etapa, contagem e velocidade durante a transferência. Pausar atua entre etapas ou blocos. Uma conversão em andamento pode terminar antes da pausa. Cancelar interrompe o lote atual e preserva a agenda. A conclusão é opcional. Sem novidades o worker evita o aviso final.
- O WorkManager abre uma WebView interna sem Activity com os arquivos locais do aplicativo para reutilizar o mesmo motor de backup. A comunicação nativa aceita somente a página principal da origem local e operações específicas. O worker usa as contas e pastas existentes, a fila SQLite e a verificação incremental. Requer Android System WebView atualizado.
- Uma execução por vez. Falhas podem gerar até três novas tentativas com espera crescente. O limite interno por execução é de uma hora, ou 8 min 30 s se o Android recusar a promoção ao serviço em primeiro plano. A partir da versão 0.4.25, a próxima execução pode retomar por intervalo. A opção “Sempre perguntar” deixa a decisão para o próximo backup manual. Em “Enviar e excluir”, o app confere o hash remoto e verifica tamanho e data locais novamente antes de remover a origem.

### Validação no aparelho

1. Use uma pasta pequena em “Envio apenas” com uma foto e um vídeo. Faça o backup manual e confirme a notificação e o histórico.
2. Ative 15 minutos, segundo plano e Wi-Fi. Adicione uma mídia nova e volte à tela inicial do Android. Verifique a notificação expandida e as ações durante um envio grande. Não use “Forçar parada”.
3. Abra o app enquanto o worker está ativo e confirme o mesmo progresso. Teste uma janela fora do horário e uma rede não permitida. Em seguida, crie um conflito e escolha “Sempre perguntar”. Confirme que a revisão fica pendente sem substituir o arquivo.
4. Desative o automático e confirme que o agendamento é cancelado e os backups manuais continuam funcionando.

## 0.4.23 (build 27)

Em Fotos, toque na miniatura para comparar o tamanho no celular com a cópia no OneDrive. O app busca o registro da mesma versão local e do mesmo destino, mesmo que o perfil da pasta tenha mudado. Mostra a economia quando a cópia é menor. Cada envio novo registra o perfil efetivo, o método da pasta e o modo manual ou automático. Dados ausentes em backups anteriores ficam ocultos.

Ao abrir os detalhes, somente os itens vinculados à mídia selecionada são consultados no OneDrive, se a rede permitir. A consulta lê metadados, sem baixar a mídia ou iniciar backup. Sem rede, o painel identifica a última confirmação local. Se a cópia tiver mudado ou sido excluída, o perfil antigo deixa de ser exibido para ela. O histórico local sem vínculo confiável não é associado pelo nome.

## 0.4.22 (build 26)

- Abrir o app ou voltar do segundo plano reinicia a espera de 15 minutos. Não há disparo imediato. O botão manual continua disponível. A preferência do automático é mantida.
- A fila do Android usa SQLite para registrar pendências e confirmações por conta, arquivo, destino e perfil. A cada execução o app cruza a fila com as pastas ativas e dá prioridade aos pendentes dentro de cada pasta. A retomada por intervalo foi adicionada na versão 0.4.25. O índice incremental e o histórico da versão anterior continuam disponíveis.
- A confirmação usa a versão do item, a versão do conteúdo ou um hash fornecido pelo OneDrive. Nome e tamanho iguais são insuficientes. Para vídeos MP4 sem confirmação anterior, o automático com “Sempre perguntar” consulta o destino antes de comprimir. O manual pode comprimir uma vez para comparar o conteúdo. Use “Manter a versão existente” se quiser conservar a cópia remota em um conflito. Cancelar não confirma a cópia.
- Os hashes SHA-1 e SHA-256 são calculados nos blocos do envio. No modo “Enviar e excluir”, se o OneDrive não retornar um desses valores ou houver divergência, o original fica no aparelho. Em Menu → Diagnóstico há contagens da última execução.
- Teste de regressão sugerido no Android com uma pasta de teste em “Envio apenas”. Envie um vídeo, feche e reabra o app. Confirme que o backup não dispara imediatamente. Execute o backup manual duas vezes sem mudar o perfil. Na segunda conferência, espere zero envios e nenhuma recompressão. Confira também o retorno do segundo plano e o histórico.
 
## 0.4.21 (build 25)

- Em Pastas, toque no nome para editar ou na lixeira para remover o vínculo sem apagar mídias.
- Em Menu → Sincronização e conflitos, escolha regras independentes para os dois modos. Ambos começam em “Sempre perguntar”. “Melhor qualidade” compara os limites dos perfis da mesma origem conhecida, com a versão remota confirmada. Empates mantêm a cópia remota. Em caso de dúvida o app pergunta.
- O automático começa desligado. Funciona em primeiro plano na abertura, no retorno ao app e a cada 15 minutos, com intervalo mínimo de um minuto entre execuções automáticas. Respeita os métodos das pastas, inclusive “Enviar e excluir”.
- Em Menu → Rede para backup, selecione Wi-Fi, dados móveis ou ambos (padrão). A detecção de troca de rede durante o envio pode demorar alguns segundos.
- A verificação incremental começa ligada. A primeira passagem confere o acervo. Nas próximas, o app ainda lista as pastas locais e consulta as mudanças da conta no OneDrive. Caminho, identificador, tamanho, data e perfil iguais permitem pular a leitura se a versão remota continuar válida. Arquivos alterados mantendo todos esses dados locais podem passar despercebidos. Desative a opção para uma conferência completa. Falhas na consulta de mudanças também levam à conferência completa.
- Econômico usa até 720p, alvo de 2,5 Mbps a 30 fps e 5 Mbps a 60 fps, AAC 96 kbps. Personalizado permite manter o áudio ou escolher AAC de 64 a 256 kbps. Se o vídeo já está dentro dos limites ou não há economia, o original pode ser mantido.
- Na recodificação AAC o app compara o início das faixas e ajusta a reprodução no MP4 quando detecta atraso confiável de até 4096 amostras. Silêncio, taxas de amostragem diferentes ou uma lista de edição existente podem impedir o ajuste. O reprodutor precisa respeitar a lista de edição. Cópias antigas permanecem intactas até um novo envio.

## 0.4.16 (build 20)

- A barra acima da navegação abre o backup em andamento. A pausa atua entre etapas e blocos de transferência. A conversão nativa iniciada pode terminar antes da pausa. O suporte à retomada foi ampliado nas versões posteriores.
- Fotos mostra as pastas locais configuradas, ordenadas pela última modificação. Se o provedor não entregar miniaturas, o app usa ícones. O seletor por dia inclui o grupo visível. A seleção informa o tamanho total.
- Menu → Qualidade define o padrão das próximas pastas. Cada pasta pode ter sua própria configuração. A alteração vale para novos envios e não substitui itens já reconhecidos como enviados. O perfil JPEG não altera outros formatos. O modo de vídeo reduzido usa o conversor existente.
- O backup automático foi adicionado posteriormente. A limpeza manual ainda está indisponível. A opção antiga de enviar e excluir continua independente. Teste com cópias em “Envio apenas”.
- Validação local com Node 22 via `npm ci` e `npm run check`. Para o teste Android, gere o APK no workflow incluído, conecte o OneDrive e configure uma pasta de teste. Confira permissões, miniaturas, progresso nas quatro abas, retorno pelo indicador, pausa e cancelamento. Verifique os arquivos no OneDrive.

## 0.4.17 (build 21)

- Em Menu → Qualidade do backup, salve o padrão para novas pastas ou aplique os dois perfis a todas, inclusive às desativadas. Essa ação não inicia transferências. Durante o backup, a aplicação em massa fica indisponível. Em Pastas → Configurar pasta → Alterar qualidade, confirme também o botão Salvar da pasta.
- O índice identifica a conta, o destino, o caminho relativo, a mídia e a configuração efetiva do tipo de arquivo. A identidade local do vídeo continua baseada em URI, tamanho e modificação. A primeira sincronização após a atualização pode pedir uma decisão para versões antigas. A escolha Manter fica associada à versão remota e à configuração quando há eTag. Substituir exige confirmação individual. Uma nova cópia usa a renomeação automática do OneDrive.
- JPEG: corrige dimensões EXIF existentes, preserva APP4 e mantém o bloco SEF Samsung com Image_UTC_Data quando contém somente registros reconhecidos. Formatos proprietários diferentes não têm garantia de preservação. Os detalhes do histórico registram a decisão de compressão nos novos envios.
- Vídeos com lado menor acima de 1080 px usam Lanczos para caber em Full HD, H.264 com alvo de 12 a 24 Mbps conforme FPS médio. Sem dados suficientes, o alvo é 12 Mbps. O codificador do aparelho pode ajustar os parâmetros. Em caso de falha ou ausência de economia, o envio usa o original.
- Teste Android sugerido: use Envio apenas em uma pasta de teste, com vídeo 4K de grades ou linhas diagonais em movimento. Compare o original e os resultados das duas versões no mesmo quadro e escala, conferindo também rotação, duração, áudio e tamanho. Confira o histórico para distinguir vídeo convertido de original mantido.

## 0.4.18 (build 22)

Os seletores de pasta e de qualidade seguem o padrão do card de pastas. Fotos e vídeos compartilham um único botão.

Em um conflito, “Aplicar a todos” começa desmarcado. Ao marcar, a decisão vale para o conflito atual e os próximos de todas as pastas e contas desta execução. A substituição pede uma confirmação explícita para o lote. Arquivos sem eTag não são substituídos automaticamente. A decisão em lote não é gravada e o backup seguinte começa sem uma regra automática. O histórico de arquivos já tratados permanece.

## 0.4.19 (build 23)

- Menu → Qualidade do backup → Vídeos. Original mantém os bytes. Alta qualidade usa até 2160p a 35 Mbps, Equilibrado até 1080p a 12 Mbps, Econômico até 720p a 6 Mbps. Personalizado permite 480p, 720p, 1080p, 1440p ou 2160p e 1 a 100 Mbps. Os valores são alvos a 30 FPS, com fator de 1 a 2 conforme o FPS médio. O hardware pode ajustar a taxa. Sem ampliação. O antigo perfil hd corresponde a Equilibrado.
- Em MP4 compatível, a restauração copia os campos de criação e modificação de mvhd, tkhd e mdhd em UTC. Identifica faixas pelo tipo e pela ordem dentro de cada tipo, mantendo o conteúdo de mídia do arquivo convertido. Preserva a localização ©xyz e o bloco mdta de origem quando contém as chaves reconhecidas, inclusive fuso Samsung. O aplicativo não calcula datas a partir do nome.
- Se o arquivo não tiver data válida no cabeçalho do filme, for incompatível, fragmentado ou tiver moov maior que 32 MiB, o app usa o original. Se a conversão não economizar espaço, também usa o original. O destino recebe o lastModified local como antes.
- A atualização não edita a nuvem retroativamente. A nova versão da chave de vídeos comprimidos permite processar novamente a partir do original. Para validar sem substituir backups anteriores, configure uma pasta de teste vazia no OneDrive e use Envio apenas. Compare Tirada em, Modificado e localização com os dados originais.

## 0.4.20 (build 24)

Selecione Otimizado em Menu → Qualidade do backup → Vídeos ou na configuração de uma pasta. Nenhuma preferência existente é alterada na atualização.

- Otimizado usa H.264 até Full HD com alvo de 5 Mbps a 30 FPS e 10 Mbps a 60 FPS. Quando há conversão e faixa de áudio, o perfil solicita AAC a 128 kbps. Os valores efetivos dependem do codificador do aparelho.
- Equilibrado mantém a configuração anterior de 12 a 24 Mbps e o fluxo de áudio anterior. O índice distingue o Otimizado do Personalizado com a mesma resolução e taxa de vídeo.
- Continuam valendo a validação de datas e a retenção do arquivo original quando não há economia. Para comparar os perfis, use pastas de destino diferentes no OneDrive e o método Envio apenas.
