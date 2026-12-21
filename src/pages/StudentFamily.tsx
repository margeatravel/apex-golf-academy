import { InternalHeader } from '@/components/InternalHeader';
import { SocialFooter } from '@/components/SocialFooter';
import { FamilyPanel } from '@/components/family/FamilyPanel';

/** Student portal "Family" page. */
export default function StudentFamily() {
  return (
    <div className="app-bg min-h-screen">
      <InternalHeader titleKey="misc.navFamily" subtitleKey="misc.familySubtitle" backTo="/dashboard" />
      <main className="container mx-auto px-4 py-6 max-w-2xl pb-24">
        <FamilyPanel />
      </main>
      <SocialFooter />
    </div>
  );
}
