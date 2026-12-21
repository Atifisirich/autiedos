import { View } from 'react-native';
import { childName, fmtDate, istToday, loadHomework } from '@autoed/shared/erp-portal';
import { supabase } from '../../src/supabase';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Card, Empty, Failed, Loading, Pill, Screen, T, useTheme } from '../../src/ui';

export default function Homework() {
  const { child, L, lang } = useSession();
  const p = useTheme();
  const today = istToday();
  const q = useLoad('homework', () => loadHomework(supabase, child!), { child: true });
  if (!child) return <Screen title={L('homework.title')}><Card><Empty text={L('home.noChildren')} /></Card></Screen>;
  return (
    <Screen title={L('homework.title')} sub={childName(child)} onRefresh={q.reload} savedAt={q.savedAt}>
      {!q.data ? (q.loading ? <Loading /> : <Failed retry={() => void q.reload()} />) : q.data.posts.length === 0 ? <Card><Empty text={L('homework.none')} /></Card> : q.data.posts.map((post) => {
        const done = q.data!.submissions[post.id];
        const open = !done && post.type === 'homework' && post.due_date && post.due_date >= today;
        return (
          <Card key={post.id} title={post.title} accent={open ? p.warn : undefined}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Pill tone="none" text={L(`homework.type.${post.type}`)} />
              {done ? <Pill tone="good" text={L('homework.submitted')} /> : open && post.due_date === today ? <Pill tone="warn" text={L('app.dueToday')} /> : null}
            </View>
            <T small color={p.sub}>{(post.subject_id && q.data!.subjects[post.subject_id]) || L('homework.general')}{post.due_date ? ` · ${L('homework.due', { date: fmtDate(post.due_date, lang) })}` : ''}</T>
            {post.body ? <T>{post.body}</T> : null}
          </Card>
        );
      })}
    </Screen>
  );
}
