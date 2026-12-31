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
