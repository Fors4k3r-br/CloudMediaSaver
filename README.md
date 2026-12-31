# CloudMediaSaver
Sincroniza pastas do Android com o OneDrive (pasta `CloudMediaSaver`).

Configuração: no registro da Microsoft, adicione o URI `cloudmediasaver://auth` (plataforma móvel e desktop) e crie no GitHub a variável `ID_DO_APLICATIVO_MICROSOFT`.
APK: workflow "APK de teste".

Versões: 0.4.1, 0.4.2 … 0.4.99, depois 0.5.0.

## 0.4.16 (build 20)

- A barra acima da navegação abre o backup em andamento. A pausa atua entre etapas e blocos de transferência. A conversão nativa iniciada pode terminar antes da pausa. Não há retomada após fechar o aplicativo.
- Fotos mostra as pastas locais configuradas, ordenadas pela última modificação. Se o provedor não entregar miniaturas, o app usa ícones. O seletor por dia inclui o grupo visível. A seleção informa o tamanho total.
- Menu → Qualidade define o padrão das próximas pastas. Cada pasta pode ter sua própria configuração. A alteração vale para novos envios e não substitui itens já reconhecidos como enviados. O perfil JPEG não altera outros formatos. O modo de vídeo reduzido usa o conversor existente.
- Backup automático e limpeza manual ainda estão indisponíveis. A opção antiga de enviar e excluir continua independente. Teste com cópias em “Envio apenas”.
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
