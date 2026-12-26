'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Check, Copy, KeyRound, Pencil, Plus, RotateCw, Trash2, Webhook } from 'lucide-react';
import type { UseQueryResult } from '@tanstack/react-query';
import { API_RATE_LIMIT, API_SCOPES, WEBHOOK_EVENTS, createApiKeySchema, webhookSchema } from '@resort/shared';
import type { ApiCallRecord, ApiKeyRecord, WebhookDeliveryRecord, WebhookInput, WebhookRecord } from '@resort/shared';
import { useStamp } from '@/components/bookings/use-stamp';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { API_URL } from '@/lib/api/client';
import { LOG_PAGE, integrationsApi, useApiCalls, useApiKeys, useDeliveries, useIntegrationMutation, useWebhooks } from '@/lib/api/hooks/integrations';
import { isApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';

/** Settings, Integrations: what connects the property's own website, and what happened on that connection. */
export function IntegrationSettings() {
  const t = useTranslations('settings.integrations');
  const propertyId = useCurrentProperty()?.id ?? '';
  const canEdit = useSession().can('settings.manage');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="space-y-gutter">
        <Card className="space-y-3">
          <CardTitle>{t('address')}</CardTitle>
          <p className="text-small text-muted">{t('addressText', { limit: API_RATE_LIMIT })}</p>
          <CopyBox label={t('address')} value={`${API_URL}/api/v1/public`} />
        </Card>
        <Keys propertyId={propertyId} canEdit={canEdit} />
        <Webhooks propertyId={propertyId} canEdit={canEdit} />
        <Deliveries propertyId={propertyId} canEdit={canEdit} />
        <Calls propertyId={propertyId} />
      </div>
    </>
  );
}

function CopyBox({ label, value }: { label: string; value: string }) {
  const t = useTranslations('settings.integrations');
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => setCopied(true),
      () => toast({ title: t('copyFailed'), tone: 'danger' }),
    );
  return (
    <div className="flex items-center gap-2 rounded-panel bg-surface-2 py-2 ps-4 pe-2">
      <code dir="ltr" className="min-w-0 flex-1 break-all text-small text-ink">{value}</code>
      <Button variant="ghost" size="icon" aria-label={copied ? t('copied') : t('copy', { name: label })} onClick={() => void copy()}>
        {copied ? <Check className="size-4 text-success" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </Button>
    </div>
  );
}

function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  const t = useTranslations('settings.integrations');
  if (query.isError) return <ErrorState action={<Button variant="secondary" onClick={() => void query.refetch()}>{t('retry')}</Button>} />;
  return query.data ? children(query.data) : <Skeleton className="mt-4 h-24 w-full" />;
}

function SectionHead({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 max-w-2xl">
        <CardTitle>{title}</CardTitle>
        <p className="mt-1 text-small text-muted">{text}</p>
      </div>
      {action}
    </div>
  );
}

/** Tick boxes for a list of which at least one is needed. */
function Choices<T extends string>({ legend, all, chosen, onChange, labelOf, hintOf }: { legend: string; all: readonly T[]; chosen: readonly T[]; onChange: (next: T[]) => void; labelOf: (v: T) => string; hintOf: (v: T) => string }) {
  return (
    <fieldset>
      <legend className="mb-2 text-small text-muted">{legend}</legend>
      <ul className="space-y-3">
        {all.map((v) => (
          <li key={v}>
            <label className="flex items-start gap-3 text-small">
              <Checkbox checked={chosen.includes(v)} onCheckedChange={(on) => onChange(all.filter((x) => (x === v ? on === true : chosen.includes(x))))} />
              <span>
                <span className="block text-body-strong text-ink">{labelOf(v)}</span>
                <span className="block text-muted">{hintOf(v)}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/** A key or secret: the one time it can be read. */
function Secret({ title, text, label, value, onClose }: { title: string; text: string; label: string; value: string; onClose: () => void }) {
  const t = useTranslations('settings.integrations');
  return (
    <>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{text}</DialogDescription>
      <div className="mt-6"><CopyBox label={label} value={value} /></div>
      <DialogFooter><Button onClick={onClose}>{t('done')}</Button></DialogFooter>
    </>
  );
}

// ---- Keys ------------------------------------------------------------------------------------------------------------

function Keys({ propertyId, canEdit }: { propertyId: string; canEdit: boolean }) {
  const t = useTranslations('settings.integrations.keys');
  const stamp = useStamp();
  const message = useApiErrorMessage();
  const keys = useApiKeys(propertyId);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyRecord | null>(null);
  const revoke = useIntegrationMutation(propertyId, (id: string) => integrationsApi.revokeKey(propertyId, id));
  return (
    <Card>
      <SectionHead title={t('title')} text={t('text')} action={canEdit ? <Button size="sm" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden />{t('create')}</Button> : null} />
      <Loaded query={keys}>
        {(rows) =>
          rows.length === 0 ? <EmptyState icon={KeyRound} title={t('empty')} /> : (
            <ul className="mt-3 divide-y divide-default">
              {rows.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
                  <div className="min-w-48 flex-1 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">
                      {k.name}
                      <code dir="ltr" className="text-small text-muted">{`${k.prefix}…`}</code>
                    </p>
                    <p className="flex flex-wrap gap-1.5">{k.scopes.map((s) => <Badge key={s}>{t(`scopes.${s}.name`)}</Badge>)}</p>
                    <p className="text-caption text-faint">{t('created', { by: k.createdBy, at: stamp(k.createdAt) })}</p>
                  </div>
                  <span className="text-small text-muted">{k.lastUsedAt ? t('used', { at: stamp(k.lastUsedAt) }) : t('unused')}</span>
                  {k.revokedAt ? <Badge tone="danger">{t('revoked')}</Badge> : canEdit ? <Button variant="ghost" size="sm" aria-label={t('revokeNamed', { name: k.name })} onClick={() => setRevoking(k)}>{t('revoke')}</Button> : null}
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      {creating ? <KeyDialog propertyId={propertyId} onClose={() => setCreating(false)} /> : null}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t('revokeTitle', { name: revoking?.name ?? '' })}
        description={t('revokeText')}
        confirmLabel={t('revoke')}
        danger
        loading={revoke.isPending}
        onConfirm={() =>
          revoking &&
          revoke.mutate(revoking.id, {
            onSuccess: () => {
              toast({ title: t('revokedToast', { name: revoking.name }), tone: 'success' });
              setRevoking(null);
            },
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          })
        }
      />
    </Card>
  );
}

function KeyDialog({ propertyId, onClose }: { propertyId: string; onClose: () => void }) {
  const t = useTranslations('settings.integrations.keys');
  const message = useApiErrorMessage();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState([...API_SCOPES]);
  const [bad, setBad] = useState(false);
  const create = useIntegrationMutation(propertyId, () => integrationsApi.createKey(propertyId, { name, scopes }));
  const submit = () => {
    if (!createApiKeySchema.safeParse({ name, scopes }).success) return setBad(true);
    setBad(false);
    create.mutate(undefined, { onError: (e) => toast({ title: isApiError(e) && e.code === 'conflict' ? t('limit') : message(e), tone: 'danger' }) });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {create.data ? <Secret title={t('ready')} text={t('readyText')} label={t('key')} value={create.data.key} onClose={onClose} /> : (
          <>
            <DialogTitle>{t('dialogTitle')}</DialogTitle>
            <DialogDescription>{t('dialogText')}</DialogDescription>
            <div className="mt-6 space-y-6">
              <Field label={t('name')} hint={t('nameHint')} invalid={bad && name.trim().length < 2}>{(p) => <Input {...p} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />}</Field>
              <Choices legend={t('scope')} all={API_SCOPES} chosen={scopes} onChange={setScopes} labelOf={(s) => t(`scopes.${s}.name`)} hintOf={(s) => t(`scopes.${s}.text`)} />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
              <Button disabled={scopes.length === 0} loading={create.isPending} onClick={submit}>{t('create')}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- Webhooks --------------------------------------------------------------------------------------------------------

function Webhooks({ propertyId, canEdit }: { propertyId: string; canEdit: boolean }) {
  const t = useTranslations('settings.integrations.webhooks');
  const message = useApiErrorMessage();
  const hooks = useWebhooks(propertyId);
  const [editing, setEditing] = useState<WebhookRecord | 'new' | null>(null);
  const [deleting, setDeleting] = useState<WebhookRecord | null>(null);
  const remove = useIntegrationMutation(propertyId, (id: string) => integrationsApi.removeWebhook(propertyId, id));
  return (
    <Card>
      <SectionHead title={t('title')} text={t('text')} action={canEdit ? <Button size="sm" variant="secondary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />{t('add')}</Button> : null} />
      <Loaded query={hooks}>
        {(rows) =>
          rows.length === 0 ? <EmptyState icon={Webhook} title={t('empty')} /> : (
            <ul className="mt-3 divide-y divide-default">
              {rows.map((h) => (
                <li key={h.id} className="flex items-center gap-2 py-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p dir="ltr" className="break-all text-start text-body-strong text-ink">{h.url}</p>
                    <p className="flex flex-wrap gap-1.5">
                      {h.events.map((e) => <Badge key={e}>{t(`events.${e}.name`)}</Badge>)}
                      {h.active ? null : <Badge tone="warning">{t('paused')}</Badge>}
                    </p>
                  </div>
                  {canEdit ? (
                    <>
                      <Button variant="ghost" size="icon" aria-label={t('edit', { url: h.url })} onClick={() => setEditing(h)}><Pencil className="size-4" aria-hidden /></Button>
                      <Button variant="ghost" size="icon" aria-label={t('delete', { url: h.url })} onClick={() => setDeleting(h)}><Trash2 className="size-4" aria-hidden /></Button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      {editing ? <WebhookDialog propertyId={propertyId} hook={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t('deleteTitle')}
        description={t('deleteText', { url: deleting?.url ?? '' })}
        confirmLabel={t('deleteConfirm')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast({ title: t('deleted'), tone: 'success' });
              setDeleting(null);
            },
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          })
        }
      />
    </Card>
  );
}

function WebhookDialog({ propertyId, hook, onClose }: { propertyId: string; hook: WebhookRecord | null; onClose: () => void }) {
  const t = useTranslations('settings.integrations.webhooks');
  const message = useApiErrorMessage();
  const [v, setV] = useState<Required<WebhookInput>>({ url: hook?.url ?? 'https://', events: hook?.events ?? [...WEBHOOK_EVENTS], active: hook?.active ?? true });
  const [bad, setBad] = useState(false);
  const [secret, setSecret] = useState('');
  const save = useIntegrationMutation(propertyId, async () => {
    if (hook) await integrationsApi.updateWebhook(propertyId, hook.id, v);
    else setSecret((await integrationsApi.createWebhook(propertyId, v)).secret);
  });
  const submit = () => {
    if (!webhookSchema.safeParse(v).success) return setBad(true);
    setBad(false);
    save.mutate(undefined, {
      onSuccess: () => {
        if (!hook) return;
        toast({ title: t('saved'), tone: 'success' });
        onClose();
      },
      onError: (e) => {
        if (isApiError(e) && e.fields && 'url' in e.fields) return setBad(true);
        toast({ title: isApiError(e) && e.code === 'conflict' ? t('limit') : message(e), tone: 'danger' });
      },
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {secret ? <Secret title={t('ready')} text={t('readyText')} label={t('secret')} value={secret} onClose={onClose} /> : (
          <>
            <DialogTitle>{hook ? t('editTitle') : t('addTitle')}</DialogTitle>
            <DialogDescription>{t('dialogText')}</DialogDescription>
            <div className="mt-6 space-y-6">
              <Field label={t('url')} hint={t('urlHint')} invalid={bad}>{(p) => <Input {...p} type="url" dir="ltr" value={v.url} maxLength={500} onChange={(e) => setV({ ...v, url: e.target.value })} />}</Field>
              {bad ? <p className="text-small text-muted">{t('urlHint')}</p> : null}
              <Choices legend={t('send')} all={WEBHOOK_EVENTS} chosen={v.events} onChange={(events) => setV({ ...v, events })} labelOf={(e) => t(`events.${e}.name`)} hintOf={(e) => t(`events.${e}.text`)} />
              <label className="flex items-center gap-3 text-small text-ink">
                <Switch checked={v.active} onCheckedChange={(active) => setV({ ...v, active })} />
                {t('active')}
              </label>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
              <Button disabled={v.events.length === 0} loading={save.isPending} onClick={submit}>{t('save')}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- Logs ------------------------------------------------------------------------------------------------------------

function Pager({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  const t = useTranslations('kit.dataTable');
  const pages = Math.max(1, Math.ceil(total / LOG_PAGE));
  if (pages === 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>{t('previous')}</Button>
      <span className="text-small text-muted">{t('page', { page, pages })}</span>
      <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>{t('next')}</Button>
    </div>
  );
}

const DELIVERY_TONE = { pending: 'warning', delivered: 'success', failed: 'danger' } as const;

function Deliveries({ propertyId, canEdit }: { propertyId: string; canEdit: boolean }) {
  const t = useTranslations('settings.integrations.deliveries');
  const te = useTranslations('settings.integrations.webhooks.events');
  const stamp = useStamp();
  const message = useApiErrorMessage();
  const [page, setPage] = useState(1);
  const log = useDeliveries(propertyId, page);
  const resend = useIntegrationMutation(propertyId, (id: string) => integrationsApi.resend(propertyId, id));
  const answer = (d: WebhookDeliveryRecord) => (d.responseStatus !== null ? t('answered', { status: String(d.responseStatus) }) : d.error ? t('noAnswer') : t('notSent'));
  return (
    <Card>
      <SectionHead title={t('title')} text={t('text')} />
      <Loaded query={log}>
        {({ data, meta }) =>
          data.length === 0 ? <p className="mt-4 text-small text-muted">{t('empty')}</p> : (
            <>
              <ul className="mt-3 divide-y divide-default">
                {data.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                    <div className="min-w-48 flex-1">
                      <p className="text-body-strong text-ink">{t('line', { event: te(`${d.event}.name`), reference: d.reference })}</p>
                      <p dir="ltr" className="truncate text-start text-small text-muted">{d.url}</p>
                      <p className="text-caption text-faint">{t('tries', { at: stamp(d.createdAt), count: d.attempts, answer: answer(d) })}</p>
                      {d.status === 'pending' && d.nextAttemptAt && d.attempts > 0 ? <p className="text-caption text-warning">{t('next', { at: stamp(d.nextAttemptAt) })}</p> : null}
                    </div>
                    <Badge tone={DELIVERY_TONE[d.status]}>{t(`status.${d.status}`)}</Badge>
                    {canEdit && (d.status !== 'pending' || d.attempts > 0) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t('resendNamed', { reference: d.reference })}
                        loading={resend.isPending && resend.variables === d.id}
                        disabled={resend.isPending}
                        onClick={() => resend.mutate(d.id, { onSuccess: (r) => toast(r.status === 'delivered' ? { title: t('resent'), tone: 'success' } : { title: t('resendFailed'), tone: 'warning' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
                      >
                        <RotateCw className="size-4" aria-hidden />
                        {t('resend')}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <Pager page={page} total={meta.total} onChange={setPage} />
            </>
          )
        }
      </Loaded>
    </Card>
  );
}

function Calls({ propertyId }: { propertyId: string }) {
  const t = useTranslations('settings.integrations.calls');
  const stamp = useStamp();
  const format = useFormatter();
  const [page, setPage] = useState(1);
  const log = useApiCalls(propertyId, page);
  const tone = (c: ApiCallRecord) => (c.status < 400 ? 'success' : c.status < 500 ? 'warning' : 'danger');
  return (
    <Card>
      <SectionHead title={t('title')} text={t('text')} />
      <Loaded query={log}>
        {({ data, meta }) =>
          data.length === 0 ? <p className="mt-4 text-small text-muted">{t('empty')}</p> : (
            <>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-small">
                  <thead className="text-caption text-muted">
                    <tr>{(['time', 'key', 'request', 'result', 'ms'] as const).map((k) => <th key={k} scope="col" className="py-2 pe-4 text-start font-normal">{t(k)}</th>)}</tr>
                  </thead>
                  <tbody>
                    {data.map((c) => (
                      <tr key={c.id} className="border-t border-default text-ink">
                        <td className="whitespace-nowrap py-2 pe-4 text-muted">{stamp(c.at)}</td>
                        <td className="py-2 pe-4">{c.keyName}</td>
                        <td className="py-2 pe-4"><code dir="ltr" className="break-all">{`${c.method} ${c.path}`}</code></td>
                        <td className="py-2 pe-4"><Badge tone={tone(c)}>{c.status}</Badge></td>
                        <td className="whitespace-nowrap py-2 text-muted">{t('took', { ms: format.number(c.ms) })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} total={meta.total} onChange={setPage} />
            </>
          )
        }
      </Loaded>
    </Card>
  );
}
