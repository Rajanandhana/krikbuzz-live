import React, { useState, useRef, useEffect } from 'react';
import { Mic, MicOff, Send, Loader2, ShieldCheck } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import { MediaImage } from './MediaImage.tsx';

interface AskEntry {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  refused?: boolean;
  engine?: string;
}

const EXAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'How many runs have been scored?',
  'How many wickets have fallen?',
  'What is the current run rate?',
  'Which team is leading?',
  'How many runs were scored in the previous over?',
  'What is the current partnership?',
];

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

interface AskMatchPanelProps {
  matchId: string;
  matchTitle: string;
}

export function AskMatchPanel({ matchId, matchTitle }: AskMatchPanelProps) {
  const [messages, setMessages] = useState<AskEntry[]>([
    {
      id: 0,
      role: 'assistant',
      text: `Ask anything about ${matchTitle}. Every answer is strictly grounded in stored ball-by-ball statistics — if a figure is unavailable, I will say so clearly.`,
      engine: 'grounded',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    setVoiceSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const askQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || loading) return;

    setInput('');
    const userMsg: AskEntry = { id: Date.now(), role: 'user', text: question };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const res = await apiFetch<{ answer: string; refused?: boolean; engine?: string }>(
        `/api/matches/${encodeURIComponent(matchId)}/ask`,
        {
          method: 'POST',
          body: JSON.stringify({ question }),
        },
      );
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text: res.answer,
          refused: res.refused,
          engine: res.engine,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text: err instanceof ApiError ? err.message : 'Unable to reach Ask the Match right now.',
          refused: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        void askQuestion(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);

    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  return (
    <div className="kb-surface flex min-h-[540px] flex-col rounded-2xl overflow-hidden">
      <div className="flex items-center gap-4 border-b border-white/10 px-5 py-4">
        <MediaImage
          src="/src/assets/images/ai_match_visual_1797957124288.jpg"
          alt="Ask the Match visual emblem"
          className="h-12 w-12 shrink-0 rounded-xl object-cover"
        />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#F7FAFC]">
            Ask the Match
          </h2>
          <p className="flex items-center gap-1.5 text-xs text-[#A9B7C7]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#16C7B7]" aria-hidden="true" />
            <span className="truncate">Grounded strictly in stored SQL match statistics</span>
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-white/10 px-5 py-3">
        {EXAMPLE_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void askQuestion(q)}
            className="min-h-[34px] rounded-lg border border-white/10 bg-[#071426] px-3 py-1.5 text-xs text-[#A9B7C7] transition-colors hover:border-[#B7F34A]/50 hover:text-[#F7FAFC] whitespace-nowrap"
          >
            {q}
          </button>
        ))}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-live="polite">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'bg-[#B7F34A] font-medium text-[#071426]'
                  : m.refused
                    ? 'border border-[#FF9F43]/35 bg-[#FF9F43]/10 text-[#FFD0A3]'
                    : 'bg-[#122438] text-[#F7FAFC]'
              }`}
            >
              <p>{m.text}</p>
              {m.role === 'assistant' && m.engine && (
                <p className="mt-1.5 text-[11px] text-[#A9B7C7]">
                  Source: {m.engine === 'gemini' ? 'Gemini + SQL snapshot' : 'SQL match snapshot'}
                  {m.refused ? ' · Insufficient data refused' : ''}
                </p>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-[#A9B7C7]">
            <Loader2 className="h-4 w-4 animate-spin text-[#16C7B7]" />
            Checking stored match statistics...
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void askQuestion(input);
        }}
        className="flex items-center gap-2 border-t border-white/10 p-3"
      >
        {voiceSupported && (
          <button
            type="button"
            onClick={toggleVoice}
            aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
            title={listening ? 'Listening — click to stop' : 'Speak your question'}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
              listening
                ? 'bg-[#FF4757] text-white'
                : 'border border-white/15 bg-[#071426] text-[#16C7B7] hover:border-[#16C7B7]'
            }`}
          >
            {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>
        )}
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about score, run rate, top scorer, extras..."
          aria-label="Ask the Match question"
          className="h-11 flex-1 rounded-xl border border-white/15 bg-[#071426] px-3.5 text-sm text-[#F7FAFC] placeholder-[#A9B7C7]/60 focus:border-[#B7F34A] focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          aria-label="Send question"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#B7F34A] text-[#071426] transition-transform hover:brightness-105 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
