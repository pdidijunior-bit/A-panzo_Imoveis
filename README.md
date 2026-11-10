# A.PANZO Imobiliária — Sistema Web Imobiliário

Plataforma web moderna, de alta performance e totalmente responsiva desenvolvida para a **A.PANZO - Comércio & Prestação de Serviços, LDA (Imobiliária)** em Angola.

O projeto está 100% desacoplado, sem bloqueios de rede, com carregamento instantâneo (0ms de latência), pronto para ser editado no **VS Code** e preparado para receber uma **nova base de dados paga** e **hospedagem nova**.

---

## 🚀 Como Rodar o Projeto no VS Code

### Pré-requisitos
- [Node.js](https://nodejs.org/) versão 18 ou superior instalada no computador.
- Editor [Visual Studio Code](https://code.visualstudio.com/).

### Passo a Passo:
1. **Baixar / Extrair os arquivos:**
   Abra a pasta do projeto no VS Code (`Arquivo` > `Abrir Pasta...`).

2. **Instalar as dependências:**
   Abra o terminal integrado do VS Code (`Ctrl + ~` ou `Terminal` > `Novo Terminal`) e execute:
   ```bash
   npm install
   ```

3. **Iniciar o servidor de desenvolvimento:**
   ```bash
   npm run dev
   ```

4. **Aceder no navegador:**
   Abra no seu navegador o endereço indicado (geralmente [http://localhost:3000](http://localhost:3000) ou [http://localhost:5173](http://localhost:5173)).

---

## 📦 Como Gerar o Build de Produção para Hospedagem

Para gerar os arquivos finais otimizados para qualquer servidor web ou hospedagem (Vercel, Netlify, cPanel, Hostinger, Apache, Nginx):

```bash
npm run build
```

Isso criará a pasta `dist/` com arquivos HTML, CSS e JavaScript puros, minificados e de carregamento ultrarrápido.

---

## 🌐 Onde e Como Hospedar

O projeto pode ser publicado sem nenhuma barreira em qualquer serviço:

1. **Vercel (Recomendado - Grátis ou Pago):**
   - Conecte o repositório GitHub à Vercel.
   - O arquivo `vercel.json` já está incluído no projeto e configurado para rotas SPA.
   - A publicação ocorre em segundos.

2. **Netlify:**
   - Arraste a pasta `dist/` para o painel do Netlify ou conecte via Git.

3. **Hospedagem Compartilhada (cPanel, Hostinger, Locaweb):**
   - Execute `npm run build`.
   - Pegue o conteúdo da pasta `dist/` e faça upload via FTP ou Gerenciador de Arquivos para a pasta `public_html/`.

4. **VPS / Servidor Dedicado (Nginx / Apache):**
   - Aponte o `root` do Nginx para a pasta `dist/` com `try_files $uri $uri/ /index.html;`.

---

## 🗄️ Como Conectar a Nova Base de Dados Paga

O projeto acompanha o script oficial completo: `/database_schema.sql`.

Quando contratar a sua nova base de dados paga (**PostgreSQL**, **Supabase**, **Neon Pro**, **Cloud SQL** ou **AWS RDS**):

1. **Criar as Tabelas:**
   - Abra o Console SQL do seu provedor de banco de dados.
   - Copie todo o código do arquivo `database_schema.sql` e execute.
   - Todas as tabelas (`properties`, `categories`, `locations`, `partners`, `site_settings`, `conversations`, `messages`, etc.) e índices serão criados automaticamente.

2. **Configurar as Variáveis de Ambiente:**
   - No seu arquivo `.env`, preencha:
     ```env
     VITE_STORAGE_MODE="remote"
     VITE_DATABASE_URL="sua_string_de_conexao_aqui"
     ```

*Nota: Enquanto não conectar o banco pago, o site continuará funcionando perfeitamente no **Modo Local**, guardando os dados de forma persistente e instantânea no navegador.*

---

## 🔐 Autenticação com Firebase (Google Login & Cadastro)

O sistema de login e cadastro com conta Google e Email/Senha está ativo e configurado com o **Firebase Authentication**:

- **Botão "Fazer Login" no Topo Direito:** Permite que clientes e corretores acessem instantaneamente.
- **Área do Cliente:** Acesso a Imóveis Favoritos, Radar de Alertas e Histórico de Chat.
- **Domínios Autorizados no Firebase:**
  Ao hospedar em um novo domínio (ex: `apanzoimobiliaria.com`), lembre-se de ir ao [Firebase Console](https://console.firebase.google.com/) > `Authentication` > `Settings` > `Authorized domains` e adicionar o seu domínio para o login Google funcionar no seu endereço oficial.

---

## 🛡️ Acesso Administrativo (Painel ADM)

- **Email do Administrador Mestre:** `anoterlove132@gmail.com`
- **Chave de Acesso Direta (Senha Mestre):** Acesse o Painel Administrativo com a chave mestre predefinida.
- **Funcionalidades Administrativas:**
  - Publicação e edição de imóveis com fotos em lote e vídeos.
  - Folha Excel dinâmica para gestão de corretores e parceiros da **Área B12**.
  - Chat online em tempo real com clientes.
  - Edição do letreiro da página inicial, contactos de WhatsApp e informações institucionais.
  - **Exportar Backup (.json):** Baixe a qualquer momento um arquivo JSON com todos os dados cadastrados no site.
  - **Resetar Imóveis:** Permite limpar o catálogo de imóveis sempre que desejar começar do zero.

---

## 📁 Estrutura de Arquivos Principais

```
├── database_schema.sql     # Script SQL universal para sua nova base de dados paga
├── index.html              # Ponto de entrada HTML com SEO e OpenGraph
├── package.json            # Dependências e scripts do projeto
├── README.md               # Este guia completo de instruções
├── vercel.json             # Configuração para deploy na Vercel
├── vite.config.ts          # Configuração do Vite e Tailwind CSS
└── src/
    ├── App.tsx             # Aplicação principal
    ├── main.tsx            # Inicialização React 19
    ├── types.ts            # Tipagens TypeScript completas
    ├── components/         # Componentes modulares
    │   ├── Navbar.tsx             # Barra de navegação com botão de Login Google
    │   ├── AdminPanel.tsx         # Painel administrativo e folha Excel B12
    │   ├── PartnerPortal.tsx      # Portal de cadastro de parceiros e corretores
    │   ├── PropertyCard.tsx       # Cartão do imóvel com identificação de parceiro
    │   ├── PropertyDetailModal.tsx# Modal de detalhes com galeria e vídeo mobile-friendly
    │   ├── RealTimeChat.tsx       # Chat de atendimento ao cliente
    │   ├── AuthModal.tsx          # Modal de login/cadastro com Google
    │   ├── HeroSearch.tsx         # Busca avançada e filtros
    │   └── Footer.tsx             # Rodapé institucional
    ├── context/
    │   ├── AuthContext.tsx        # Gerenciamento de sessão com Firebase Auth
    │   └── FavoritesAndAlertsContext.tsx # Favoritos e notificações
    └── lib/
        ├── dbConfig.ts     # Configuração de modo local / remoto
        ├── dbService.ts    # Serviço de banco de dados desacoplado e rápido
        ├── defaultData.ts  # Dados padrão de Angola (categorias, localizações)
        ├── firebase.ts     # Inicialização oficial do Firebase Auth
        └── mediaUtils.ts   # Processamento assíncrono de fotos e vídeos
```

---

## 📞 Suporte & Licença
**A.PANZO - Comércio & Prestação de Serviços, LDA**  
*Serviço com Qualidade e Confiança em Angola.*
