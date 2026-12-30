import React, { useState, useEffect, useRef } from 'react';
import {
  MessageCircle,
  X,
  Send,
  Headphones,
  User,
  Check,
  CheckCheck,
  Building,
  Minimize2,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { dbService } from '../lib/dbService';
import {
  enqueueLiveSupport,
  setTypingIndicator,
  subscribeToSupportOnlineStatus,
  subscribeToTyping,
} from '../lib/rtdbService';
import { buildDeterministicAssistantReply } from '../lib/assistantRules';
import { sanitizeWhatsappDigits } from '../lib/sanitizer';
import type { Message, Property, SiteSettings } from '../types';
import { useAuth } from '../context/AuthContext';

interface RealTimeChatProps {
  isOpen: boolean;
  onClose: () => void;
  attachedProperty?: Property | null;
  onClearAttachedProperty?: () => void;
  agencyPhone: string;
  agencyWhatsapp: string;
  catalogProperties?: Property[];
  siteSettings?: SiteSettings | null;
}

export const RealTimeChat: React.FC<RealTimeChatProps> = ({
  isOpen,
  onClose,
  attachedProperty,
  onClearAttachedProperty,
  agencyWhatsapp,
  catalogProperties = [],
  siteSettings = null,
}) => {
  const { currentUser, ensureAnonymousSession } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputMessage, setInputMessage] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [isRegistered, setIsRegistered] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [conversationId, setConversationId] = useState('');
  const [visitorUid, setVisitorUid] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);
  const [agentsOnline, setAgentsOnline] = useState(false);
  const [agentTyping, setAgentTyping] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<number | null>(null);

  // Restore saved chat profile and authenticated/anonymous UID
  useEffect(() => {
    if (currentUser) {
      setVisitorUid(currentUser.uid);
      if (!currentUser.isAnonymous) {
        setClientName(currentUser.displayName || currentUser.email || 'Cliente');
        setIsRegistered(true);
      }
    }
    const savedName = localStorage.getItem('apanzo_visitor_name');
    const savedPhone = localStorage.getItem('apanzo_visitor_phone');
    const savedConvId = localStorage.getItem('apanzo_conversation_id');
    if (savedName && !clientName) {
      setClientName(savedName);
      setIsRegistered(true);
    }
    if (savedPhone && !clientPhone) {
      setClientPhone(savedPhone);
    }
    if (savedConvId && !conversationId) {
      setConversationId(savedConvId);
    }
  }, [currentUser]);

  // Subscribe to RTDB live support online status
  useEffect(() => {
    if (!isOpen) return;
    return subscribeToSupportOnlineStatus(setAgentsOnline);
  }, [isOpen]);

  // Subscribe to RTDB typing indicator for active conversation
  useEffect(() => {
    if (!isOpen || !conversationId || !visitorUid) {
      setAgentTyping(false);
      return;
    }
    return subscribeToTyping(conversationId, visitorUid, setAgentTyping);
  }, [isOpen, conversationId, visitorUid]);

  // Subscribe to Firestore messages ONLY when chat is open & registered with valid conversationId
  useEffect(() => {
    if (!conversationId || !isRegistered || !isOpen || isMinimized) return;

    const unsubscribe = dbService.subscribeMessages(conversationId, (incomingMessages) => {
      setMessages(incomingMessages);
      dbService.markConversationRead(conversationId, 'client');
    });

    return () => unsubscribe();
  }, [conversationId, isRegistered, isOpen, isMinimized]);

  useEffect(() => {
    if (isOpen && !isMinimized) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, isMinimized, agentTyping]);

  const handleTypingChange = (value: string) => {
    setInputMessage(value);
    if (!conversationId || !visitorUid) return;
    setTypingIndicator(conversationId, visitorUid, Boolean(value.trim()));
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      setTypingIndicator(conversationId, visitorUid, false);
    }, 3000);
  };

  const dispatchMessage = async (textToSend: string, activeUid: string, activeConvId: string) => {
    setSendError(null);
    setLastFailedText(null);
    setSending(true);

    try {
      const assistant = buildDeterministicAssistantReply({
        query: textToSend,
        attachedProperty,
        properties: catalogProperties,
        settings: siteSettings,
      });

      const resolvedConvId = await dbService.sendClientMessage({
        conversationId: activeConvId,
        visitorId: activeUid,
        clientName: clientName.trim() || 'Cliente',
        clientPhone: clientPhone.trim(),
        text: textToSend,
        propertyId: attachedProperty?.id,
        propertyCode: attachedProperty?.code,
        propertyTitle: attachedProperty?.title,
        botReplyText: agentsOnline ? undefined : assistant.text,
      });

      if (resolvedConvId !== activeConvId) {
        setConversationId(resolvedConvId);
        localStorage.setItem('apanzo_conversation_id', resolvedConvId);
      }

      if (assistant.suggestHandoff) {
        enqueueLiveSupport(activeUid, resolvedConvId, attachedProperty?.title || textToSend.slice(0, 60));
      }

      setTypingIndicator(resolvedConvId, activeUid, false);
      if (onClearAttachedProperty) onClearAttachedProperty();
    } catch (err) {
      console.error('[Chat] Falha ao enviar mensagem:', err);
      setSendError(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar a mensagem. Tente novamente.'
      );
      setLastFailedText(textToSend);
    } finally {
      setSending(false);
    }
  };

  const handleStartChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim() || sending) return;

    setSendError(null);
    setSending(true);
    try {
      const user = await ensureAnonymousSession();
      const uid = user.uid;
      setVisitorUid(uid);

      localStorage.setItem('apanzo_visitor_name', clientName.trim());
      if (clientPhone.trim()) {
        localStorage.setItem('apanzo_visitor_phone', clientPhone.trim());
      }

      const convId = await dbService.findOrCreateConversation({
        visitorId: uid,
        clientName: clientName.trim(),
        clientPhone: clientPhone.trim(),
        clientEmail: user.email || undefined,
        propertyId: attachedProperty?.id,
        propertyCode: attachedProperty?.code,
        propertyTitle: attachedProperty?.title,
      });
      setConversationId(convId);
      localStorage.setItem('apanzo_conversation_id', convId);
      setIsRegistered(true);

      const attachedCode = attachedProperty
        ? attachedProperty.code || String(attachedProperty.id || '').slice(0, 6).toUpperCase()
        : '';
      const welcomeText = attachedProperty
        ? `Olá! Tenho interesse no imóvel "${attachedProperty.title || 'Imóvel'}" (Cód: ${attachedCode}).`
        : 'Olá! Gostaria de falar com um consultor da A.PANZO Imobiliária.';

      await dispatchMessage(welcomeText, uid, convId);
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : 'Falha ao iniciar conversa. Verifique a ligação ou use o WhatsApp.'
      );
      setSending(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const textToSend = inputMessage.trim();
    if (!textToSend || sending) return;

    setInputMessage('');
    try {
      const user = visitorUid ? { uid: visitorUid } : await ensureAnonymousSession();
      await dispatchMessage(textToSend, user.uid, conversationId);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Erro ao autenticar sessão de chat.');
      setLastFailedText(textToSend);
    }
  };

  const handleRetry = async () => {
    if (!lastFailedText || sending) return;
    const text = lastFailedText;
    const user = visitorUid ? { uid: visitorUid } : await ensureAnonymousSession();
    await dispatchMessage(text, user.uid, conversationId);
  };

  if (!isOpen) return null;

  const cleanWhatsapp = sanitizeWhatsappDigits(agencyWhatsapp || siteSettings?.whatsapp || '');

  // Minimized floating bar (distinct from Close!)
  if (isMinimized) {
    return (
      <button
        type="button"
        onClick={() => setIsMinimized(false)}
        className="fixed bottom-4 right-4 z-50 px-4 py-3 bg-slate-950 text-white rounded-full shadow-2xl border border-amber-500/40 flex items-center gap-2.5 cursor-pointer hover:bg-slate-900 transition-colors"
      >
        <span className={`w-2.5 h-2.5 rounded-full ${agentsOnline ? 'bg-emerald-400' : 'bg-amber-400'}`} />
        <Headphones className="w-4 h-4 text-amber-400" />
        <span className="text-xs font-bold">Chat A.PANZO</span>
      </button>
    );
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 w-full max-w-sm sm:max-w-md bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col h-[520px] max-h-[85vh]">
      {/* Chat Header */}
      <div className="px-4 py-3.5 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 text-white flex items-center justify-between border-b border-amber-500/30">
        <div className="flex items-center gap-2.5">
          <div className="relative">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-bold shadow-xs">
              <Headphones className="w-5 h-5" />
            </div>
            <span
              className={`absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${
                agentsOnline ? 'bg-emerald-500' : 'bg-amber-400'
              }`}
            />
          </div>

          <div>
            <h3 className="font-bold text-sm text-white leading-tight">
              A.PANZO Imobiliária
            </h3>
            <p className="text-[11px] text-amber-300 font-medium">
              {agentsOnline ? 'Consultor online agora' : 'Assistente & Fila de atendimento'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            title="Minimizar chat"
            aria-label="Minimizar chat"
          >
            <Minimize2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsMinimized(false);
              onClose();
            }}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            title="Fechar chat"
            aria-label="Fechar chat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Registration Screen */}
      {!isRegistered ? (
        <div className="p-6 flex-1 flex flex-col justify-center bg-slate-50 text-center">
          <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto mb-3">
            <User className="w-6 h-6" />
          </div>
          <h4 className="font-brand-display text-lg font-bold text-slate-900">
            Fale Connosco Agora
          </h4>
          <p className="text-xs text-slate-500 mt-1 mb-5">
            Indique o seu nome para iniciar o atendimento personalizado com os nossos consultores.
          </p>

          {sendError && (
            <div className="mb-3 p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-[11px] text-rose-700 flex items-start gap-2 text-left">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{sendError}</span>
            </div>
          )}

          <form onSubmit={handleStartChat} className="space-y-3 text-left">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                O seu Nome *
              </label>
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Ex: João Baptista"
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Contacto Telefónico / WhatsApp (Opcional)
              </label>
              <input
                type="tel"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="Ex: 923 000 000"
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <button
              type="submit"
              disabled={sending}
              className="w-full py-2.5 bg-[#0052A5] hover:bg-[#003366] disabled:opacity-60 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all shadow-sm mt-2 cursor-pointer"
            >
              {sending ? 'A iniciar...' : 'Iniciar Conversa'}
            </button>
          </form>

          {cleanWhatsapp && (
            <div className="mt-4 pt-3 border-t border-slate-200">
              <a
                href={`https://wa.me/${cleanWhatsapp}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-emerald-600 font-bold hover:underline"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Falar diretamente no WhatsApp
              </a>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col justify-between bg-slate-50/50 overflow-hidden">
          {attachedProperty && (
            <div className="p-2.5 bg-blue-50 border-b border-blue-200 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 truncate">
                <Building className="w-4 h-4 text-[#0052A5] shrink-0" />
                <span className="truncate font-semibold text-[#003366]">
                  Imóvel: {attachedProperty.title} ({attachedProperty.code})
                </span>
              </div>
              {onClearAttachedProperty && (
                <button
                  type="button"
                  onClick={onClearAttachedProperty}
                  className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Messages Stream */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-xs text-xs text-slate-700 space-y-1">
              <p className="font-bold text-[#0052A5] flex items-center gap-1.5">
                <Headphones className="w-3.5 h-3.5" /> A.PANZO Imobiliária
              </p>
              <p>
                Bem-vindo ao canal de atendimento. Pergunte sobre disponibilidade, valores ou peça contacto direto com um consultor.
              </p>
            </div>

            {messages.map((msg) => {
              const isUser = msg.sender === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <span className="text-[10px] text-slate-400 px-1 mb-0.5">
                    {msg.senderName}
                  </span>
                  <div
                    className={`max-w-[85%] px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed shadow-xs ${
                      isUser
                        ? 'bg-[#0052A5] text-white rounded-tr-none'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-tl-none'
                    }`}
                  >
                    <p className="whitespace-pre-line">{msg.text}</p>
                    <div
                      className={`flex items-center justify-end gap-1 mt-1 text-[9px] ${
                        isUser ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      <span>
                        {new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {isUser &&
                        (msg.read ? (
                          <CheckCheck className="w-3 h-3 text-blue-200" />
                        ) : (
                          <Check className="w-3 h-3 text-white/70" />
                        ))}
                    </div>
                  </div>
                </div>
              );
            })}

            {agentTyping && (
              <div className="flex items-start">
                <div className="px-3 py-2 bg-white border border-slate-200 rounded-2xl rounded-tl-none text-[11px] text-slate-500 italic">
                  Consultor a escrever...
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {sendError && (
            <div className="px-3 py-2 bg-rose-50 border-t border-rose-200 flex items-center justify-between gap-2 text-[11px] text-rose-700">
              <span className="truncate">{sendError}</span>
              {lastFailedText && (
                <button
                  type="button"
                  onClick={handleRetry}
                  className="shrink-0 inline-flex items-center gap-1 font-bold text-rose-800 hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Tentar
                </button>
              )}
            </div>
          )}

          <div className="px-3 py-1.5 bg-white border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span className="font-medium">Angola</span>
            {cleanWhatsapp && (
              <a
                href={`https://wa.me/${cleanWhatsapp}?text=${encodeURIComponent(
                  'Olá A.PANZO Imobiliária! Gostaria de dar continuidade à conversa no WhatsApp.'
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-700 font-bold hover:underline flex items-center gap-1"
              >
                <MessageCircle className="w-3 h-3" />
                Abrir WhatsApp
              </a>
            )}
          </div>

          <form
            onSubmit={handleSendMessage}
            className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <input
              type="text"
              value={inputMessage}
              onChange={(e) => handleTypingChange(e.target.value)}
              placeholder="Escreva a sua mensagem..."
              className="flex-1 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500 focus:bg-white"
            />
            <button
              type="submit"
              disabled={!inputMessage.trim() || sending}
              className="p-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-xl transition-all shadow-xs cursor-pointer"
              title="Enviar mensagem"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
