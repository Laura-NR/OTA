'use client';

import type { MessageDto } from '@ota/schemas';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from '@ota/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { useTelemetry } from '@/components/telemetry/telemetry-provider';
import { prefersReducedMotion } from '@/lib/display';

/**
 * Traveler ↔ operations thread (spec §3.5) for one booking. History loads over
 * HTTP and replies post through the same endpoint the email fallback hangs off;
 * the socket only feeds the back-office, so the storefront refreshes on send.
 */
/** T-Events `message_sent` carries the message's size, never its words. */
function lengthBucket(text: string): 'short' | 'medium' | 'long' {
  return text.length <= 80 ? 'short' : text.length <= 400 ? 'medium' : 'long';
}

export function MessageThread({
  reservationId,
  bookingCode,
}: {
  reservationId: string;
  bookingCode: string;
}) {
  const { track } = useTelemetry();
  const t = useTranslations('account.messages');
  const tSender = useTranslations('account.sender');
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    fetch(`/api/ota/reservations/${reservationId}/messages`, {
      headers: { accept: 'application/json' },
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(t('loadError'));
        }
        return (await response.json()) as MessageDto[];
      })
      .then((rows) => {
        if (active) setMessages(rows);
      })
      .catch(() => {
        if (active) setError(t('loadError'));
      });
    return () => {
      active = false;
    };
  }, [reservationId, t]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, [messages]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = body.trim();
    if (!trimmed) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/ota/reservations/${reservationId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: trimmed }),
      });
      if (!response.ok) {
        throw new Error(t('sendError'));
      }
      const message = (await response.json()) as MessageDto;
      track('message_sent', {
        booking_code: bookingCode,
        length_bucket: lengthBucket(trimmed),
      });
      setMessages((current) => [...current, message]);
      setBody('');
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : t('sendError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <Alert variant="destructive">{error}</Alert> : null}

        {/* A named Tab stop, so a long thread scrolls by keyboard (WCAG 2.1.1). */}
        <div
          role="region"
          aria-label={t('conversation')}
          tabIndex={0}
          className="max-h-80 space-y-3 overflow-y-auto rounded-md border p-4"
        >
          {messages.length === 0 ? (
            <p className="text-body-sm text-muted">{t('empty')}</p>
          ) : (
            messages.map((message) => (
              <div
                key={message.id}
                className={
                  message.sender === 'TRAVELER'
                    ? 'flex justify-end'
                    : 'flex justify-start'
                }
              >
                <div
                  className={
                    message.sender === 'TRAVELER'
                      ? 'max-w-[80%] rounded-lg bg-action-primary px-3 py-2 text-body-sm text-on-primary'
                      : 'max-w-[80%] rounded-lg bg-sunken px-3 py-2 text-body-sm text-default'
                  }
                >
                  <p className="whitespace-pre-wrap">{message.body}</p>
                  <p className="mt-1 text-[10px] opacity-70">
                    {tSender(message.sender)} ·{' '}
                    {new Date(message.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        <form className="flex gap-2" onSubmit={send}>
          <Input
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={t('placeholder')}
            aria-label={t('title')}
          />
          <Button type="submit" disabled={busy || !body.trim()}>
            {busy ? t('sending') : t('send')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
