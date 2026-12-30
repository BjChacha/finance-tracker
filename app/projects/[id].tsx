import { useLocalSearchParams } from 'expo-router';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { ProjectDetailScreen } from '@/features/projects/components/project-detail-screen';
import { zh } from '@/i18n/zh';

function param(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** 单个项目详情：聚合统计、图表、项目复盘与关联交易。 */
export default function ProjectDetailRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const projectId = param(params.id);
  return (
    <SecondarySheetScreen title={zh.projects.detailTitle}>
      {projectId ? <ProjectDetailScreen projectId={projectId} /> : null}
    </SecondarySheetScreen>
  );
}
