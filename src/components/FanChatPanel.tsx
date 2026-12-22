import React, { useState, useRef, useEffect } from 'react';
import { Send, Loader2, ShieldAlert, Lock } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import type { ChatMessageItem } from '../hooks/useMatchSocket.ts';
import type { AuthUser } from './types.ts';

interface FanChatPanelProps {
  matchId: string;
  messages: ChatMessageItem[];
  loading: boolean;
  user: AuthUser | null;
  onRequireSignIn: () => void;
  onMessageSent: (msg: ChatMessageItem) => void;
}

export function FanChatPanel({
  matchId,
  messages,
  loading,
  user,
  onRequireSignIn,
  onMessageSent,
}: FanChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ status?: number; text: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireSignIn();
      return;
    }
    const clean = text.trim();
    if (!clean || sending) return;

    setSending(true);
    setErrorBanner(null);
    try {
      const res = await apiFetch<{ message: ChatMessageItem }>(
        `/api/matches/${encodeURIComponent(matchId)}/chat`,
        {
          method: 'POST',
          requireAuth: true,
          body: JSON.stringify({ text: clean }),
        },
      );
      setText('');
      onMessageSent(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setErrorBanner({
            status: 429,
            text: 'Rate limit reached (max 5 messages in 10 seconds). Please pause briefly.',
          });
        } else if (err.status === 422) {
          setErrorBanner({
            status: 422,
            text: `Blocked by moderation: ${err.message}`,
          });
        } else {
          setErrorBanner({ status: err.status, text: err.message });
        }
      } else {
        setErrorBanner({ text: 'Unable to send message right now.' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="kb-surface flex min-h-[520px] flex-col rounded-2xl overflow-hidden">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#F7FAFC]">
            Live Fan Chat
          </h2>
          <p className="text-xs text-[#A9B7C7]">
            Moderated automatically · Max 5 messages per 10 seconds
          </p>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4" aria-live="polite">
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-14 animate-pulse rounded-xl bg-white/5" />
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center text-sm text-[#A9B7C7]">
            <p className="font-medium text-[#F7FAFC]">No messages yet</p>
            <p className="mt-1 max-w-xs text-xs">
              Start the conversation around this match. Keep banter respectful and cricket-focused.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user && m.userId === user.id;
            const timeStr = new Date(m.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <div
                key={m.id}
                className={`flex items-start gap-3 ${isMine ? 'flex-row-reverse' : ''}`}
              >
                {m.userAvatar ? (
                  <img
                    src={m.userAvatar}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#16C7B7]/20 text-xs font-bold text-[#16C7B7]">
                    {m.userName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className={`max-w-[78%] ${isMine ? 'text-right' : ''}`}>
                  <div className={`flex items-center gap-2 text-[11px] text-[#A9B7C7] ${isMine ? 'justify-end' : ''}`}>
                    <span className="font-medium text-[#F7FAFC]">{m.userName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-data">{timeStr}</span>
                  </div>
                  <p
                    className={`mt-1 inline-block rounded-2xl px-3.5 py-2 text-left text-sm leading-snug ${
                      isMine
                        ? 'bg-[#16C7B7] font-medium text-[#071426]'
                        : 'bg-[#122438] text-[#F7FAFC]'
                    }`}
                  >
                    {m.text}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {errorBanner && (
        <div
          role="alert"
          className={`mx-4 mb-2 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            errorBanner.status === 429
              ? 'border-[#FF9F43]/40 bg-[#FF9F43]/10 text-[#FFD0A3]'
              : 'border-[#FF4757]/40 bg-[#FF4757]/10 text-[#FF9BA4]'
          }`}
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorBanner.text}</span>
        </div>
      )}

      {user ? (
        <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-white/10 p-3">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={400}
            placeholder="Share your reaction to the match..."
            aria-label="Chat message"
            className="h-11 flex-1 rounded-xl border border-white/15 bg-[#071426] px-3.5 text-sm text-[#F7FAFC] placeholder-[#A9B7C7]/60 focus:border-[#B7F34A] focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label="Send chat message"
            className="flex h-11 min-w-[44px] items-center justify-center rounded-xl bg-[#B7F34A] px-3 text-[#071426] transition-transform hover:brightness-105 disabled:opacity-50"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
          <p className="flex items-center gap-2 text-xs text-[#A9B7C7]">
            <Lock className="h-4 w-4 shrink-0 text-[#16C7B7]" />
            Sign in to post in live fan chat.
          </p>
          <button
            type="button"
            onClick={onRequireSignIn}
            className="min-h-[38px] rounded-lg bg-[#B7F34A] px-4 text-xs font-bold text-[#071426] whitespace-nowrap"
          >
            Sign In
          </button>
        </div>
      )}
    </div>
  );
}
