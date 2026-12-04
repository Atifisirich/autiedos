import { useLocalSearchParams } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import type { DailyPlan } from '@autoed/shared';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Banner, Card, ErrorNote, Heading, Loading, Pill, s, T } from '../../src/ui';

interface PlanView {
  id: string;
  status: string;
  plan_date: string | null;
  subject_name: string;
  topic_name: string | null;
  section_name: string | null;
  teacher_name: string;
  content: Partial<DailyPlan> | null;
  cover_substitution_id?: string | null;
}

/** Lesson plan of the day, read only and compact for the classroom: objectives, materials, flow with minutes, questions. */
export default function Plan() {
  const { t } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const plan = useLoad<PlanView>(id ? `/lesson-plans/${id}` : null);
  const p = plan.data;
  if (!p) return plan.loading ? <Loading /> : <ErrorNote error={plan.error} />;
  const c = p.content ?? {};
  const homework = c.homework?.description;
  return (
    <ScrollView style={s.screen} refreshControl={<RefreshControl refreshing={plan.loading} onRefresh={plan.reload} />}>
      {plan.stale && <Banner text={t('staffApp.savedCopy')} />}
      <Card>
        <T bold style={{ fontSize: 18 }}>{p.topic_name ?? p.subject_name}</T>
        <T sub>{[p.subject_name, p.section_name, p.plan_date?.slice(0, 10)].filter(Boolean).join(' · ')}</T>
        <View style={s.row}>
          <Pill text={t(`status.${p.status}`)} />
          {p.cover_substitution_id && <Pill tone="purple" text={t('lesson2.cover.badge')} />}
        </View>
        {p.cover_substitution_id && <T sub>{t('lesson2.cover.readOnly')}</T>}
      </Card>
      {c.warm_up && (
        <Card tone="amber">
          <T bold>{c.warm_up.activity}</T>
          <T sub>{c.warm_up.because}</T>
        </Card>
      )}
      {!!c.objectives?.length && (
        <>
          <Heading>{t('lesson2.section.objectives')}</Heading>
          <Card>{c.objectives.map((o, n) => <T key={n}>{`• ${o.text}`}</T>)}</Card>
        </>
      )}
      {!!c.materials?.length && (
        <>
          <Heading>{t('lesson2.section.materials')}</Heading>
          <Card>{c.materials.map((m, n) => <T key={n}>{`• ${m}`}</T>)}</Card>
        </>
      )}
      {!!c.flow?.length && (
        <>
          <Heading>{t('lesson2.section.flow')}</Heading>
          {c.flow.map((f, n) => (
            <Card key={n}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T bold>{t(`staffApp.phase.${f.phase}`)}</T>
                <Pill text={t('staffApp.minutesBy', { n: f.minutes })} />
              </View>
              <T>{f.teacher_activity}</T>
              <T sub>{f.student_activity}</T>
            </Card>
          ))}
        </>
      )}
      {!!c.questions?.length && (
        <>
          <Heading>{t('lesson2.section.questions')}</Heading>
          <Card>{c.questions.map((q, n) => <T key={n}>{`${n + 1}. ${q.text}`}</T>)}</Card>
        </>
      )}
      {!!c.exit_ticket?.length && (
        <>
          <Heading>{t('lesson2.section.exit_ticket')}</Heading>
          <Card>{c.exit_ticket.map((q, n) => <T key={n}>{`${n + 1}. ${q.question}`}</T>)}</Card>
        </>
      )}
      {!!homework && (
        <>
          <Heading>{t('lesson2.section.homework')}</Heading>
          <Card><T>{homework}</T></Card>
        </>
      )}
      <View style={{ height: 32 }} />
    </ScrollView>
  );
}
