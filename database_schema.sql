-- =========================================================================
-- A.PANZO IMOBILIÁRIA — SCHEMA OFICIAL DA BASE DE DADOS (SQL)
-- =========================================================================
-- Compatível com: PostgreSQL (v14+), Supabase, Neon Pro, AWS RDS, Cloud SQL
-- Instruções:
--   1. Crie uma nova base de dados no seu provedor pago (ex: 'apanzo_db').
--   2. Abra o Editor SQL ou terminal psql.
--   3. Copie todo o conteúdo deste arquivo e execute.
-- =========================================================================

-- Extensões opcionais recomendadas no PostgreSQL
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- -------------------------------------------------------------------------
-- 1. UTILIZADORES E ADMINISTRADORES
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  uid VARCHAR(128) PRIMARY KEY,
  email VARCHAR(180) NOT NULL UNIQUE,
  display_name VARCHAR(180),
  photo_url TEXT,
  phone VARCHAR(60),
  role VARCHAR(32) NOT NULL DEFAULT 'user', -- 'user', 'partner', 'admin'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admins (
  id VARCHAR(64) PRIMARY KEY,
  email VARCHAR(180) NOT NULL UNIQUE,
  role VARCHAR(32) NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Insere o administrador mestre
INSERT INTO admins (id, email, role)
VALUES ('admin-master', 'anoterlove132@gmail.com', 'admin')
ON CONFLICT (email) DO NOTHING;

-- -------------------------------------------------------------------------
-- 2. CATEGORIAS DE IMÓVEIS
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  type VARCHAR(32) NOT NULL DEFAULT 'residential', -- 'residential', 'commercial', 'land', 'service'
  icon VARCHAR(64),
  order_index INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Categorias padrão de Angola
INSERT INTO categories (id, name, slug, type, icon, order_index, is_active) VALUES
  ('cat-casas-t1', 'Casas T1', 'casas-t1', 'residential', 'Home', 1, TRUE),
  ('cat-casas-t2', 'Casas T2', 'casas-t2', 'residential', 'Home', 2, TRUE),
  ('cat-casas-t3', 'Casas T3', 'casas-t3', 'residential', 'Home', 3, TRUE),
  ('cat-casas-t4', 'Casas T4', 'casas-t4', 'residential', 'Home', 4, TRUE),
  ('cat-casas-t4-plus', 'Casas T4+ e Superiores', 'casas-t4-plus', 'residential', 'Home', 5, TRUE),
  ('cat-apartamentos', 'Apartamentos', 'apartamentos', 'residential', 'Building2', 6, TRUE),
  ('cat-vivendas', 'Vivendas', 'vivendas', 'residential', 'Castle', 7, TRUE),
  ('cat-terrenos', 'Terrenos', 'terrenos', 'land', 'Trees', 8, TRUE),
  ('cat-espacos-comerciais', 'Espaços Comerciais', 'espacos-comerciais', 'commercial', 'Store', 9, TRUE),
  ('cat-escritorios', 'Escritórios', 'escritorios', 'commercial', 'Briefcase', 10, TRUE),
  ('cat-empreendimentos', 'Empreendimentos', 'empreendimentos', 'residential', 'Building', 11, TRUE),
  ('cat-servicos-imobiliarios', 'Serviços Imobiliários', 'servicos-imobiliarios', 'service', 'FileText', 12, TRUE)
ON CONFLICT (id) DO NOTHING;

-- -------------------------------------------------------------------------
-- 3. LOCALIZAÇÕES (PROVÍNCIAS E MUNICÍPIOS DE ANGOLA)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS locations (
  id VARCHAR(64) PRIMARY KEY,
  province VARCHAR(100) NOT NULL UNIQUE,
  municipalities JSONB NOT NULL DEFAULT '[]'::jsonb,
  order_index INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO locations (id, province, municipalities, order_index) VALUES
  ('loc-luanda', 'Luanda', '["Luanda (Ingombota)", "Talatona", "Belas", "Maianga", "Kilamba Kiaxi", "Viana", "Cacuaco", "Cazenga", "Icolo e Bengo", "Quiçama"]'::jsonb, 1),
  ('loc-malanje', 'Malanje', '["Malanje (Sede)", "Calandula", "Cangandala", "Cacuso", "Kiwaba Nzoji", "Massango", "Marimba", "Mucari", "Quela"]'::jsonb, 2),
  ('loc-benguela', 'Benguela', '["Benguela", "Lobito", "Catumbela", "Baía Farta", "Ganda"]'::jsonb, 3),
  ('loc-huila', 'Huíla', '["Lubango", "Humpata", "Chibia", "Matala"]'::jsonb, 4),
  ('loc-huambo', 'Huambo', '["Huambo", "Caála", "Bailundo"]'::jsonb, 5),
  ('loc-cabinda', 'Cabinda', '["Cabinda", "Cacongo", "Buco-Zau"]'::jsonb, 6)
ON CONFLICT (id) DO NOTHING;

-- -------------------------------------------------------------------------
-- 4. CONFIGURAÇÕES INSTITUCIONAIS DO SITE
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS site_settings (
  id VARCHAR(64) PRIMARY KEY DEFAULT 'default',
  hero_title VARCHAR(255) NOT NULL,
  hero_subtitle TEXT NOT NULL,
  hero_banner_image VARCHAR(500),
  marquee_notice TEXT,
  show_marquee BOOLEAN NOT NULL DEFAULT TRUE,
  about_story TEXT,
  about_mission TEXT,
  about_vision TEXT,
  about_values JSONB DEFAULT '[]'::jsonb,
  services_list JSONB DEFAULT '[]'::jsonb,
  phone VARCHAR(60),
  phone2 VARCHAR(60),
  phone3 VARCHAR(60),
  whatsapp VARCHAR(60),
  email VARCHAR(160),
  email2 VARCHAR(160),
  website VARCHAR(160),
  instagram VARCHAR(100),
  facebook VARCHAR(100),
  address TEXT,
  working_hours VARCHAR(120),
  logo_url VARCHAR(500),
  profile_photo_url VARCHAR(500),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -------------------------------------------------------------------------
-- 5. PERFIL DE PARCEIROS E CORRETORES CREDENCIADOS (ÁREA B12)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partners (
  id VARCHAR(128) PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  company_name VARCHAR(180) NOT NULL,
  nif VARCHAR(60) NOT NULL,
  technical_responsible VARCHAR(140) NOT NULL,
  email VARCHAR(160) NOT NULL,
  phone VARCHAR(60) NOT NULL,
  address TEXT NOT NULL,
  province VARCHAR(100),
  municipality VARCHAR(100),
  validation_documents TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'pending', -- 'pending', 'active', 'suspended'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partners_status ON partners (status);
CREATE INDEX IF NOT EXISTS idx_partners_email ON partners (email);

-- -------------------------------------------------------------------------
-- 6. CATÁLOGO PRINCIPAL DE IMÓVEIS (VENDAS, ARRENDAMENTOS, TRESPASSES)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS properties (
  id VARCHAR(128) PRIMARY KEY,
  code VARCHAR(40) NOT NULL,
  title VARCHAR(255) NOT NULL,
  deal_type VARCHAR(32) NOT NULL DEFAULT 'venda', -- 'venda', 'arrendamento', 'trespasse'
  category VARCHAR(64) NOT NULL,
  category_name VARCHAR(120) NOT NULL,
  price NUMERIC(15, 2) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'AOA',
  is_negotiable BOOLEAN NOT NULL DEFAULT FALSE,
  province VARCHAR(100) NOT NULL,
  municipality VARCHAR(100) NOT NULL,
  neighborhood VARCHAR(120) NOT NULL,
  address_reference VARCHAR(255),
  area NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  bedrooms INT NOT NULL DEFAULT 0,
  bathrooms INT NOT NULL DEFAULT 0,
  parking_spaces INT NOT NULL DEFAULT 0,
  condition VARCHAR(32) NOT NULL DEFAULT 'usado', -- 'novo', 'usado', 'em_construcao', 'renovado'
  status VARCHAR(32) NOT NULL DEFAULT 'disponivel', -- 'disponivel', 'reservado', 'vendido', 'arrendado'
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  features JSONB DEFAULT '[]'::jsonb,
  description TEXT NOT NULL,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  video_url VARCHAR(500),
  has_video BOOLEAN NOT NULL DEFAULT FALSE,
  views_count INT NOT NULL DEFAULT 0,
  published_by VARCHAR(128) DEFAULT 'A.PANZO Imobiliária',
  partner_company_name VARCHAR(180),
  partner_id VARCHAR(128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_properties_deal_type ON properties (deal_type);
CREATE INDEX IF NOT EXISTS idx_properties_category ON properties (category);
CREATE INDEX IF NOT EXISTS idx_properties_province ON properties (province);
CREATE INDEX IF NOT EXISTS idx_properties_municipality ON properties (municipality);
CREATE INDEX IF NOT EXISTS idx_properties_price ON properties (price);
CREATE INDEX IF NOT EXISTS idx_properties_status ON properties (status);
CREATE INDEX IF NOT EXISTS idx_properties_created_at ON properties (created_at DESC);

-- -------------------------------------------------------------------------
-- 7. FAVORITOS DOS CLIENTES
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS favorites (
  id VARCHAR(256) PRIMARY KEY, -- formato: {userId}_{propertyId}
  user_id VARCHAR(128) NOT NULL,
  property_id VARCHAR(128) NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_favorites_user_id ON favorites (user_id);

-- -------------------------------------------------------------------------
-- 8. RADAR IMOBILIÁRIO (ALERTAS DE BUSCA)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS property_alerts (
  id VARCHAR(128) PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  name VARCHAR(140) NOT NULL,
  deal_type VARCHAR(32) NOT NULL DEFAULT 'todos',
  category VARCHAR(64) DEFAULT '',
  province VARCHAR(100) DEFAULT '',
  municipality VARCHAR(100) DEFAULT '',
  bedrooms VARCHAR(20) DEFAULT 'todos',
  min_price NUMERIC(15, 2),
  max_price NUMERIC(15, 2),
  keyword VARCHAR(120) DEFAULT '',
  notify_channel VARCHAR(32) NOT NULL DEFAULT 'whatsapp',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_property_alerts_user ON property_alerts (user_id);

-- -------------------------------------------------------------------------
-- 9. NOTIFICAÇÕES DO SISTEMA E ALERTAS
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS alert_notifications (
  id VARCHAR(128) PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  alert_id VARCHAR(128) NOT NULL,
  alert_name VARCHAR(140) NOT NULL,
  property_id VARCHAR(128) NOT NULL,
  property_title VARCHAR(255) NOT NULL,
  property_code VARCHAR(40),
  property_price NUMERIC(15, 2) NOT NULL DEFAULT 0,
  property_image TEXT,
  deal_type VARCHAR(32) NOT NULL DEFAULT 'venda',
  location VARCHAR(180),
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON alert_notifications (user_id, read);

-- -------------------------------------------------------------------------
-- 10. CHAT ONLINE EM TEMPO REAL & ATENDIMENTO
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id VARCHAR(128) PRIMARY KEY,
  visitor_id VARCHAR(128) NOT NULL,
  client_name VARCHAR(140) NOT NULL,
  client_phone VARCHAR(60),
  last_message TEXT NOT NULL DEFAULT '',
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unread_by_admin INT NOT NULL DEFAULT 0,
  unread_by_user INT NOT NULL DEFAULT 0,
  property_interest_id VARCHAR(128),
  property_title VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_last_msg ON conversations (last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id VARCHAR(128) PRIMARY KEY,
  conversation_id VARCHAR(128) NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender VARCHAR(20) NOT NULL, -- 'user', 'admin'
  sender_name VARCHAR(140) NOT NULL,
  text TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, timestamp ASC);

-- =========================================================================
-- FIM DO SCRIPT DE MIGRAÇÃO
-- A.PANZO Imobiliária — Serviço com Qualidade e Confiança
-- =========================================================================
