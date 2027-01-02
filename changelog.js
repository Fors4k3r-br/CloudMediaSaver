// Única fonte da versão e do build do aplicativo.
export const APP_VERSION = '0.4.32';
export const APP_BUILD = 36;

export const CHANGELOG = [
  {version:'0.4.32',build:36,date:'2027-01-01',changes:[
    'A nova tentativa confere o caminho e o identificador no OneDrive. Uma mudança de versão exige confirmação do hash do original.',
    'O histórico informa o resultado da compressão local e o motivo do bloqueio quando a substituição não é autorizada.'
  ]},
  {version:'0.4.31',build:35,date:'2027-01-01',changes:[
    'Os quatro perfis de fotos em movimento mantêm a faixa AAC original, com os mesmos blocos e tempos da câmera.',
    'Configurações e histórico indicam a preservação do áudio. As opções de vídeos avulsos continuam independentes.'
  ]},
  {version:'0.4.30',build:34,date:'2027-01-01',changes:[
    'Fotos em movimento Samsung com verificação do silêncio no fim do AAC em todos os canais e correção dos blocos excedentes confirmados.',
    'Histórico com quantidade de blocos corrigidos. O original é enviado quando o sincronismo ou o silêncio não puderem ser confirmados.',
    'Validação Android em etapas separadas, com diagnóstico de falhas antes da publicação no GitHub Pages.'
  ]},
  {version:'0.4.29',build:33,date:'2027-01-01',changes:[
    'Normalização do atraso inicial do áudio na cópia temporária Samsung e restauração após a conversão.',
    'Histórico com diagnóstico MP4, nova tentativa seletiva e resumo de movimento, originais protegidos, erros e economia.',
    'Qualidade das fotos em movimento visível no card e na edição da pasta.'
  ]},
  {version:'0.4.28',build:32,date:'2027-01-01',changes:[
    'Compressão de fotos em movimento Samsung compatíveis com os perfis Alta qualidade, Equilibrado (padrão), Otimizado e Econômico.',
    'Verificação do áudio e da estrutura da foto. Envio do original em caso de falha e proteção da cópia no celular.'
  ]},
  {version:'0.4.27',build:31,date:'2027-01-01',changes:[
    'Retomada da fila após perda de conexão, com registro por arquivo no SQLite e revalidação de alterações.',
    'Espera por rede permitida separada de pausa e cancelamento. Progresso recuperado entre tentativas do Android.',
    'Notificação com itens conferidos, enviados, ignorados e pendentes. Validação e publicação web no mesmo workflow.'
  ]},
  {version:'0.4.26',build:30,date:'2027-01-01',changes:[
    'Proteção de fotos com movimento, HDR, retrato e formatos incertos. Exclusão de versões comprimidas desativada por padrão.',
    'Histórico por arquivo e retomada de exclusão com verificação de hash, origem e preferências.',
    'Índices, histórico e catálogo de fotos em SQLite. Proteção do token pelo Android Keystore.',
    'Leitura por pasta, miniaturas sob demanda e rolagem contínua. Verificação do APK debug a cada push.'
  ]},
  {version:'0.4.25',build:29,date:'2026-12-31',changes:[
    'Backup manual em segundo plano independente da agenda automática, para todas as pastas ativas ou uma pasta selecionada.',
    'Retomada por intervalo confirmado pelo OneDrive. Reutilização do vídeo comprimido quando disponível.',
    'Pausa manual persistente e decisões de conflito acessíveis ao retornar ao aplicativo.'
  ]},
  {version:'0.4.24',build:28,date:'2026-12-31',changes:[
    'Backup opcional em segundo plano com WorkManager, frequência, rede, carregamento, bateria mínima e janela de horário.',
    'Notificação de progresso do Android com pausa, retomada, cancelamento e aviso de conclusão configurável.',
    'Fila compartilhada, bloqueio de execuções simultâneas e revisão manual dos conflitos pendentes.'
  ]},
  {version:'0.4.23',build:27,date:'2026-12-31',changes:[
    'Fotos mostra os tamanhos no aparelho e no OneDrive, com a economia em bytes e percentual.',
    'Perfis, método da pasta e modo de backup registrados no envio. Consulta individual da cópia com histórico offline.'
  ]},
  {version:'0.4.22',build:26,date:'2026-12-31',changes:[
    'Abrir ou voltar ao app não inicia backup. O automático aguarda 15 minutos em primeiro plano.',
    'Fila SQLite no Android com confirmação por item e retomada dos pendentes na próxima execução.',
    'Verificação de conteúdo para vídeos, reconhecimento de alterações apenas nos metadados e proteção do original sem hash disponível.'
  ]},
  {version:'0.4.21',build:25,date:'2026-12-31',changes:[
    'Vídeo Econômico em HD com AAC a 96 kbps, ajuste de sincronismo AAC no Otimizado e áudio configurável no Personalizado.',
    'Toque no nome para editar a pasta. A lixeira remove o vínculo após confirmação.',
    'Regras independentes de conflito para backup manual e automático, com seleção de rede.',
    'Backup automático opcional em primeiro plano e verificação incremental por conta do OneDrive.'
  ]},
  {version:'0.4.20',build:24,date:'2026-12-31',changes:[
    'Perfil Otimizado para vídeos até Full HD com 5 a 10 Mbps e áudio AAC a 128 kbps.',
    'Mantidos os parâmetros e o histórico de duplicados do Equilibrado.'
  ]},
  {version:'0.4.19',build:23,date:'2026-12-31',changes:[
    'Restauração de datas de criação e modificação no MP4 e nas faixas de áudio e vídeo.',
    'Preservação de localização e metadados Samsung compatíveis, com validação antes do envio.',
    'Perfis de vídeo Original, Alta qualidade, Equilibrado, Econômico e Personalizado.'
  ]},
  {version:'0.4.18',build:22,date:'2026-12-31',changes:[
    'Seletores de pasta e qualidade com o mesmo visual do card de pastas.',
    'Aplicar a todos nos conflitos do backup atual, com confirmação para substituições.'
  ]},
  {version:'0.4.17',build:21,date:'2026-12-31',changes:[
    'Botão Alterar qualidade e escolha entre novas pastas ou todas as pastas.',
    'Vídeos Full HD com filtro Lanczos e bitrate adaptado ao FPS.',
    'Dimensões EXIF corrigidas e preservação de APP4 e dados Samsung compatíveis.',
    'Conferência de qualidade nos envios e motivo da manutenção do original no histórico.'
  ]},
  {version:'0.4.16',build:20,date:'2026-12-30',changes:[
    'Nova navegação com Início, Fotos, Pastas, Nuvens e Menu.',
    'Progresso compacto durante a navegação e pausa entre blocos.',
    'Qualidade independente de fotos JPEG e vídeos por pasta.'
  ]},
  {
    version: '0.4.15',
    build: 19,
    date: '2026-12-30',
    changes: [
      'Barra de progresso detalhada, total economizado, barra de espaço, ícones, miniaturas, telas vazias e abas Contas, Pastas e Histórico.'
    ]
  },
  {
    version: '0.4.14',
    build: 18,
    date: '2026-12-30',
    changes: [
      'Novo layout com abas deslizantes, cards de pastas com ativação e sincronização individual e histórico por execução.'
    ]
  },
  {
    version: '0.4.13',
    build: 17,
    date: '2026-12-30',
    changes: [
      'Aba Enviados e geração de APK/AAB assinados com publicação em Releases.'
    ]
  },
  {
    version: '0.4.12',
    build: 16,
    date: '2026-12-30',
    changes: [
      'Arquivos apagados do OneDrive voltam a ser enviados na próxima sincronização.'
    ]
  },
  {
    version: '0.4.11',
    build: 15,
    date: '2026-12-30',
    changes: [
      'Abas Pastas e Contas, várias contas OneDrive, configuração por par de pastas, envio com exclusão e resumo da sincronização.'
    ]
  },
  {
    version: '0.4.10',
    build: 14,
    date: '2026-12-30',
    changes: [
      'Os vídeos das pastas escolhidas passam a ser listados e enviados.'
    ]
  },
  {
    version: '0.4.9',
    build: 13,
    date: '2026-12-30',
    changes: [
      'Pede as permissões que preservam o GPS e não reenvia arquivos que já estão no OneDrive.'
    ]
  },
  {
    version: '0.4.8',
    build: 12,
    date: '2026-12-30',
    changes: [
      'Cria as pastas no OneDrive quando o envio retorna 404 e mostra o motivo de cada recusa.'
    ]
  },
  {
    version: '0.4.7',
    build: 11,
    date: '2026-12-30',
    changes: [
      'O APK lê o ID do aplicativo Microsoft de um segredo do GitHub.'
    ]
  },
  {
    version: '0.4.6',
    build: 10,
    date: '2026-12-30',
    changes: [
      'Login Microsoft direto pelo app, sem código. ID do aplicativo definido pela variável do GitHub.'
    ]
  },
  {
    version: '0.4.5',
    build: 9,
    date: '2026-12-30',
    changes: [
      'A conexão com a Microsoft é mantida ao trocar de app ou reabrir o aplicativo.'
    ]
  },
  {
    version: '0.4.4',
    build: 8,
    date: '2026-12-29',
    changes: [
      'Changelog com número de Build, usado como versionCode do Android.'
    ]
  },
  {
    version: '0.4.3',
    build: 7,
    date: '2026-12-29',
    changes: [
      'Projeto renomeado para CloudMediaSaver, versão definida no changelog.js e deploy.yml incluído.'
    ]
  },
  {
    version: '0.4.2',
    build: 6,
    date: '2026-12-29',
    changes: [
      'Tela ligada durante a sincronização.'
    ]
  },
  {
    version: '0.4.1',
    build: 5,
    date: '2026-12-29',
    changes: [
      'Compressão de vídeo para 1080p e envio em partes.'
    ]
  },
  {
    version: '0.4.0',
    build: 4,
    date: '2026-12-29',
    changes: [
      'Envio ao OneDrive e escolha de pastas.'
    ]
  },
  {
    version: '0.3.0',
    build: 3,
    date: '2026-12-29',
    changes: [
      'App novo, separado, com ícones próprios.'
    ]
  },
  {
    version: '0.2.0',
    build: 2,
    date: '2026-12-29',
    changes: [
      'Renomeação da base e módulos de pastas e deduplicação.'
    ]
  }
];
