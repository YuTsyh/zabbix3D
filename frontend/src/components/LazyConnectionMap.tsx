import { lazy, Suspense, type ComponentProps } from 'react';
import { commonText } from '../i18n/common';

const ConnectionMap = lazy(() => import('./ConnectionMap'));

export default function LazyConnectionMap(props: ComponentProps<typeof ConnectionMap>) {
  return <Suspense fallback={<span role="status">{commonText(props.lang, 'loading')}</span>}>
    <ConnectionMap {...props} />
  </Suspense>;
}
