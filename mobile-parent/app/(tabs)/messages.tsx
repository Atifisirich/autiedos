import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { fmtDate, fmtTime, friendlyError, loadCirculars, loadConversations, markCircular, replyConversation, startConversation } from '@autoed/shared/erp-portal';
import { supabase } from '../../src/supabase';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Banner, Btn, Card, Divider, Empty, Failed, Field, Loading, Pill, Screen, T, s, useTheme } from '../../src/ui';
import { TAP } from '../../src/lib/theme';

/** Circulars (with acknowledge) and two-way conversations with the school. */
export default function Messages() {
  const { child, L, lang, session, boot } = useSession();
  const p = useTheme();
  const uid = session!.user.id;
  const org = boot?.org?.id;
  const name = boot?.member.display_name ?? '';
  const q = useLoad('messages', async () => ({ circ: await loadCirculars(supabase, uid), conv: await loadConversations(supabase) }));
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [subject, setSubject] = useState('');
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function act(fn: () => Promise<unknown>) {
    setErr(null); setBusy(true);
    try { await fn(); setText(''); setSubject(''); setComposing(false); await q.reload(); } catch (e) { setErr(friendlyError(e, L('c.error'))); } finally { setBusy(false); }
  }
  return (
    <Screen title={L('messages.title')} onRefresh={q.reload} savedAt={q.savedAt}>
      {err ? <Banner tone="bad" text={err} /> : null}
      {composing && child && org ? (
        <Card title={L('messages.new')}>
          <Field label={L('messages.subject')} value={subject} onChangeText={setSubject} />
          <Field label={L('messages.body')} value={text} onChangeText={setText} multiline />
          <Btn busy={busy} disabled={!subject.trim() || !text.trim()} title={L('messages.send')} onPress={() => void act(() => startConversation(supabase, org, { subject: subject.trim(), studentId: child.id, withRole: 'class_teacher', name, body: text.trim() }))} />
          <Btn kind="secondary" title={L('c.cancel')} onPress={() => { setComposing(false); setSubject(''); setText(''); }} />
        </Card>
      ) : <Btn title={L('messages.new')} onPress={() => setComposing(true)} />}
      {!q.data ? (q.loading ? <Loading cards={2} /> : <Failed retry={() => void q.reload()} />) : (
        <>
          <Card title={L('messages.circulars')}>
            {q.data.circ.length === 0 ? <Empty text={L('messages.none')} /> : q.data.circ.map((c, i) => (
              <View key={c.id} style={{ gap: 6, paddingVertical: 4 }}>
                {i > 0 ? <Divider /> : null}
                <View style={[s.row, { alignItems: 'flex-start' }]}>
                  <T bold={!c.read_at} style={{ flex: 1 }}>{c.title}</T>
                  {!c.read_at ? <Pill tone="info" text={L('messages.unread')} /> : c.ack_at ? <Pill tone="good" text={L('messages.acked')} /> : null}
                </View>
                <T small color={p.sub}>{fmtDate(c.created_at, lang, true)}</T>
                {c.body ? <T>{c.body}</T> : null}
                {c.requires_ack && !c.ack_at ? <Btn busy={busy} title={L('messages.acknowledge')} label={`${L('messages.acknowledge')}: ${c.title}`} onPress={() => void act(() => markCircular(supabase, c.id, true))} />
                  : !c.read_at ? <Btn kind="secondary" busy={busy} title={L('messages.markRead')} label={`${L('messages.markRead')}: ${c.title}`} onPress={() => void act(() => markCircular(supabase, c.id, false))} /> : null}
              </View>
            ))}
          </Card>
          <Card title={L('messages.conversations')}>
            {q.data.conv.length === 0 ? <Empty text={L('messages.none')} /> : q.data.conv.map((c, i) => {
              const isOpen = open === c.id;
              return (
                <View key={c.id} style={{ gap: 8 }}>
                  {i > 0 ? <Divider /> : null}
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} accessibilityLabel={`${c.subject}, ${fmtDate(c.lastAt, lang)}`} onPress={() => setOpen(isOpen ? null : c.id)}
                    style={({ pressed }) => [s.row, { minHeight: TAP, opacity: pressed ? 0.6 : 1 }]}>
                    <View style={{ flex: 1 }}><T bold>{c.subject}</T><T small color={p.sub}>{fmtDate(c.lastAt, lang)}</T></View>
                    <T color={p.brandText}>{isOpen ? '▾' : '▸'}</T>
                  </Pressable>
                  {isOpen && (
                    <View style={{ gap: 8 }}>
                      {c.messages.map((m) => {
                        const mine = m.sender === uid;
                        return (
                          <View key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '88%', backgroundColor: mine ? p.brandSoft : p.surfaceAlt, borderRadius: 14, padding: 10, gap: 2 }}>
                            <T small bold color={p.sub}>{mine ? L('messages.you') : m.sender_name || L('messages.school')} · {fmtTime(m.at, lang)}</T>
                            <T>{m.body}</T>
                          </View>
                        );
                      })}
                      {c.status !== 'open' ? <T small color={p.sub}>{L('messages.closed')}</T> : org
                        ? <><Field label={L('messages.reply')} value={text} onChangeText={setText} multiline /><Btn busy={busy} disabled={!text.trim()} title={L('messages.send')} onPress={() => void act(() => replyConversation(supabase, org, c.id, name, text.trim()))} /></>
                        : null}
                    </View>
                  )}
                </View>
              );
            })}
          </Card>
        </>
      )}
    </Screen>
  );
}
