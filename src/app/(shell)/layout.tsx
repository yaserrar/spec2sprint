import { AppHeader } from '~/components/layout/app-header';

/** App chrome: the floating header, then the page. */
export default function ShellLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <AppHeader />
      <main id="main" className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        {children}
      </main>
    </div>
  );
}
