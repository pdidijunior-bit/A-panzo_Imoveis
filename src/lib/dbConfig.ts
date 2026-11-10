/**
 * =========================================================================
 * A.PANZO IMOBILIÁRIA — CONFIGURAÇÃO DA BASE DE DADOS
 * =========================================================================
 *
 * O sistema está configurado com arquitetura desacoplada:
 *
 * 1. MODO LOCAL (Ativo por padrão):
 *    - Armazenamento persistente no navegador via LocalStorage e memória reativa.
 *    - Latência zero (0ms), resposta imediata, sem bugs de rede ou quedas.
 *    - Totalmente pronto para rodar e ser editado no VS Code com `npm run dev`.
 *    - Sem necessidade de configurar banco de dados externo para testar e usar.
 *
 * 2. MODO BASE DE DADOS PAGA (Quando contratar hospedagem e banco novo):
 *    - Execute o script `/database_schema.sql` na sua nova base de dados
 *      (PostgreSQL, Supabase, Neon Pro, Cloud SQL, etc.).
 *    - Insira a string de conexão no arquivo `.env` na variável `VITE_DATABASE_URL`.
 *    - O sistema reconhecerá automaticamente a nova base de dados.
 */

export interface DatabaseConfig {
  mode: 'local' | 'remote';
  connectionUrl?: string;
  isConfigured: boolean;
}

export const DB_CONFIG: DatabaseConfig = {
  // 'local' para funcionamento autônomo offline/online sem dependências
  mode: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_STORAGE_MODE === 'remote')
    ? 'remote'
    : 'local',
  connectionUrl: typeof import.meta !== 'undefined'
    ? (import.meta.env?.VITE_DATABASE_URL || '')
    : '',
  isConfigured: Boolean(
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_DATABASE_URL
  ),
};

export default DB_CONFIG;
