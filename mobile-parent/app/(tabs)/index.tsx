import { useRouter } from 'expo-router';
import { Linking, Pressable, View } from 'react-native';
import {
  addDays, attendanceTone, childName, feeSummary, fmtDate, inr, istToday, loadCirculars, loadDirectory, loadFees, loadHomework, loadMarks, loadTimetable, nextActions,
} from '@autoed/shared/erp-portal';
import { supabase, WEB_BASE } from '../../src/supabase';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Btn, Card, Divider, Empty, Failed, Loading, Pill, Row, Screen, T, useTheme } from '../../src/ui';
import { circularsForHome, currentPeriod, hhmm, homeworkForHome, isoWeekday, istClock } from '../../src/lib/home';
import { TAP, type } from '../../src/lib/theme';

const settled = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null);

/**
 * Home: the child's day at a glance. Attendance, fees and the class directory must load (or the saved copy is shown);
 * circulars, timetable and homework are each optional, so one blocked table never blanks the whole screen.
 */
export default function Home() {
  const { child, L, lang, session } = useSession();
  const p = useTheme();
  const router = useRouter();
  const today = istToday();
  const go = (tab: string) => router.push(`/(tabs)/${tab}` as never);
  const q = useLoad('home2', async () => {
    const c = child!;
    const [marks, fees, dir, ...rest] = await Promise.all([
      loadMarks(supabase, c.id, addDays(today, -10)), loadFees(supabase, c.id), loadDirectory(supabase, c.id),
      Promise.allSettled([loadCirculars(supabase, session!.user.id), loadTimetable(supabase, c.section_id, isoWeekday(today)), loadHomework(supabase, c)]),
    ]);
    const [circ, tt, hw] = rest[0]!;
    return { marks, fees, dir, circ: settled(circ), tt: settled(tt), hw: settled(hw) };
  }, { child: true });

  if (!child) return <Screen title={L('home.noChildren')}><Card><T>{L('home.noChildrenHint')}</T></Card></Screen>;
  const d = q.data;
  const fs = d ? feeSummary(d.fees.demands, today) : null;
  const mark = d?.marks.find((m) => m.date === today);
  const tone = attendanceTone(mark?.status);
  const hw = d?.hw ? homeworkForHome(d.hw.posts, d.hw.submissions, today) : null;
  const circ = d?.circ ? circularsForHome(d.circ) : null;
  const actions = d && fs ? nextActions({ overdue: fs.overdue, approvedPasses: 0, unread: circ?.unread ?? 0, openTests: 0, homeworkDueSoon: hw?.dueSoon ?? 0, openPtmSlots: 0, bookedPtm: false }) : [];
  const now = currentPeriod(d?.tt ?? [], istClock());
  const pay = () => (WEB_BASE ? void Linking.openURL(`${WEB_BASE}/erp/parent/fees`) : go('fees'));
  const recent = (d?.marks ?? []).slice(0, 7).reverse();
  const links = ([['attendance', 'nav.attendance', '✓'], ['homework', 'nav.homework', '✎'], ['bus', 'nav.bus', '⛟'], ['requests', 'nav.requests', '✉']] as const)
    .filter(([k]) => k !== 'bus' || d?.dir.transport);

  return (
    <Screen title={childName(child)} sub={[d?.dir.section, fmtDate(today, lang, true)].filter(Boolean).join(' · ')} onRefresh={q.reload} savedAt={q.savedAt}>
      {!d ? (q.loading ? <Loading cards={4} /> : <Failed retry={() => void q.reload()} />) : (
        <>
          {actions.length > 0 && (
            <Card title={L('home.nextActions')} accent={p.warn}>
              {actions.map((a) => (
                <Row key={a.key} label={L(`action.${a.key}`, { amount: inr(fs?.overdue), n: a.count })} onPress={() => go(a.href)}
                  left={<T bold>{L(`action.${a.key}`, { amount: inr(fs?.overdue), n: a.count })}</T>} right={<T color={p.brandText}>›</T>} />
              ))}
            </Card>
          )}

          <View style={{ flexDirection: 'row', gap: 14, flexWrap: 'wrap' }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${L('home.attendanceToday')}: ${mark ? L(`att.${mark.status}`) : L('att.notMarked')}`} accessibilityHint={L('app.attendanceHint')}
              onPress={() => go('attendance')} style={({ pressed }) => [{ flex: 1, minWidth: 150, opacity: pressed ? 0.7 : 1 }]}>
              <Card title={L('home.attendanceToday')} style={{ flex: 1 }}>
                <Pill tone={tone === 'none' ? 'none' : tone} text={mark ? L(`att.${mark.status}`) : L('att.notMarked')} />
                {recent.length > 0 && (
                  <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
                    {recent.map((m) => <View key={m.date} style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: attendanceTone(m.status) === 'none' ? p.border : p[attendanceTone(m.status) as 'good' | 'bad' | 'warn' | 'info'] }} />)}
                  </View>
                )}
              </Card>
            </Pressable>

            <Card title={L('home.feesDue')} style={{ flex: 1, minWidth: 150 }} accent={fs && fs.overdue > 0 ? p.bad : undefined}>
              <T style={type.title}>{inr(fs?.due)}</T>
              {fs && fs.overdue > 0 ? <Pill tone="bad" text={L('home.overdueOf', { amount: inr(fs.overdue) })} /> : fs && fs.due === 0 ? <Pill tone="good" text={L('app.allPaid')} /> : null}
            </Card>
          </View>
          {fs && fs.due > 0 ? <Btn title={L('app.payNow', { amount: inr(fs.due) })} hint={WEB_BASE ? L('app.payHint') : undefined} onPress={pay} /> : null}

          <Card title={L('home.timetable')}>
            {d.tt === null ? <Empty text={L('app.sectionFailed')} /> : d.tt.length === 0 ? <Empty text={L('home.noClasses')} /> : d.tt.map((r, i) => {
              const on = r.seq === now;
              return (
                <View key={r.seq}>
                  {i > 0 && !on ? <Divider /> : null}
                  <View accessible accessibilityLabel={[hhmm(r.start), r.subject ?? L('app.free'), on ? L('app.now') : ''].filter(Boolean).join(', ')}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TAP, paddingHorizontal: on ? 10 : 0, borderRadius: 10, backgroundColor: on ? p.brandSoft : 'transparent' }}>
                    <T small color={on ? p.text : p.sub} style={{ width: 56, fontVariant: ['tabular-nums'] }}>{hhmm(r.start) || r.label}</T>
                    <T bold={on} style={{ flex: 1 }}>{r.subject ?? L('app.free')}</T>
                    {on ? <Pill tone="info" text={L('app.now')} /> : null}
                  </View>
                </View>
              );
            })}
          </Card>

          <Card title={L('home.homework')} action={{ title: L('app.seeAll'), onPress: () => go('homework'), label: `${L('app.seeAll')}: ${L('nav.homework')}` }}>
            {!hw ? <Empty text={L('app.sectionFailed')} /> : hw.items.length === 0 ? <Empty text={L('home.noHomework')} /> : hw.items.map(({ post, submitted, dueSoon }, i) => (
              <View key={post.id}>
                {i > 0 ? <Divider /> : null}
                <Row left={<T bold lines={2}>{post.title}</T>}
                  sub={`${(post.subject_id && d.hw!.subjects[post.subject_id]) || L('homework.general')}${post.due_date ? ` · ${L('homework.due', { date: fmtDate(post.due_date, lang) })}` : ''}`}
                  right={submitted ? <Pill tone="good" text={L('homework.submitted')} /> : dueSoon ? <Pill tone="warn" text={post.due_date === today ? L('app.dueToday') : L('app.dueSoon')} /> : undefined} />
              </View>
            ))}
          </Card>

          <Card title={L('app.circulars')} action={{ title: L('app.seeAll'), onPress: () => go('messages'), label: `${L('app.seeAll')}: ${L('app.circulars')}` }}>
            {!circ ? <Empty text={L('app.sectionFailed')} /> : circ.items.length === 0 ? <Empty text={L('app.noCirculars')} /> : circ.items.map((c, i) => (
              <View key={c.id}>
                {i > 0 ? <Divider /> : null}
                <Row onPress={() => go('messages')} label={`${c.title}${!c.read_at ? `, ${L('messages.unread')}` : ''}`}
                  left={<T bold={!c.read_at} lines={2}>{c.title}</T>} sub={fmtDate(c.created_at, lang)}
                  right={c.requires_ack && !c.ack_at ? <Pill tone="warn" text={L('app.needsAck')} /> : !c.read_at ? <Pill tone="info" text={L('messages.unread')} /> : undefined} />
              </View>
            ))}
          </Card>

          <View style={{ gap: 8 }}>
            <T variant="heading" a11yRole="header">{L('app.quickLinks')}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {links.map(([k, label, glyph]) => (
                <Pressable key={k} accessibilityRole="button" accessibilityLabel={L(label)} onPress={() => go(k)}
                  style={({ pressed }) => ({ flexGrow: 1, flexBasis: '45%', minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: p.border, backgroundColor: p.surface, opacity: pressed ? 0.7 : 1 })}>
                  <View style={{ width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brandSoft }}>
                    <T color={p.brandText} style={{ fontSize: 18, lineHeight: 22 }}>{`${glyph}︎`}</T>
                  </View>
                  <T bold style={{ flex: 1 }}>{L(label)}</T>
                </Pressable>
              ))}
            </View>
          </View>
          {d.dir.class_teacher ? <T small color={p.sub}>{L('home.classTeacher', { name: d.dir.class_teacher.name })}</T> : null}
        </>
      )}
    </Screen>
  );
}
