import { useRouter } from 'expo-router';
import { RefreshControl, ScrollView } from 'react-native';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Card, ErrorNote, Heading, Loading, s, T } from '../../src/ui';

interface Section { id: string; name: string; mode: string }

/** The sections this teacher may mark (class teacher or teaching them), then the marking screen. */
export default function Classes() {
  const { t } = useSession();
  const router = useRouter();
  const sections = useLoad<Section[]>('/student-attendance/sections');
  if (!sections.data) return sections.loading ? <Loading /> : <ErrorNote error={sections.error} />;
  return (
    <ScrollView style={s.screen} refreshControl={<RefreshControl refreshing={sections.loading} onRefresh={sections.reload} />}>
      <Heading>{t('studentAtt.chooseSection')}</Heading>
      {sections.data.map((x) => (
        <Card key={x.id} onPress={() => router.push({ pathname: '/attendance/[section]', params: { section: x.id, title: x.name } })}>
          <T bold>{x.name}</T>
        </Card>
      ))}
      {sections.data.length === 0 && <T sub style={{ padding: 16 }}>{t('common.nothingHere')}</T>}
    </ScrollView>
  );
}
