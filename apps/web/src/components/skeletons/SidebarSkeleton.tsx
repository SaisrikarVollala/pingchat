import { Search } from "lucide-react";

const SidebarSkeleton = () => {
  const skeletonContacts = Array(7).fill(null);

  return (
    <aside className="w-full md:w-[28.5vw] md:min-w-[300px] md:max-w-[400px] bg-base-100 border-r border-base-300 flex flex-col h-dvh shrink-0">
      {/* Header */}
      <div className="h-16 px-4 flex items-center shrink-0">
        <div className="skeleton h-5 w-24" />
      </div>

      {/* Search Bar */}
      <div className="px-3.5 pb-2.5 shrink-0">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-base-content/40" />
          <div className="skeleton w-full h-[42px] rounded-[11px]" />
        </div>
      </div>

      {/* Skeleton Contacts */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1 space-y-0.5">
        {skeletonContacts.map((_, idx) => (
          <div key={idx} className="w-full min-h-[72px] px-3 py-2.5 flex items-center gap-3">
            <div className="skeleton w-[46px] h-[46px] rounded-full shrink-0" />
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="skeleton h-4 w-32" />
                <div className="skeleton h-3 w-12" />
              </div>
              <div className="skeleton h-3 w-44" />
            </div>
          </div>
        ))}
      </div>

      {/* Bottom User Profile Panel Skeleton */}
      <div className="shrink-0 p-2">
        <div className="h-[66px] px-3 rounded-xl bg-base-200 border border-base-300/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="skeleton w-[42px] h-[42px] rounded-full shrink-0" />
            <div className="space-y-1.5 flex-1 min-w-0">
              <div className="skeleton h-3.5 w-24" />
              <div className="skeleton h-3 w-16" />
            </div>
          </div>
          <div className="skeleton w-8 h-8 rounded-lg shrink-0" />
        </div>
      </div>
    </aside>
  );
};

export default SidebarSkeleton;
