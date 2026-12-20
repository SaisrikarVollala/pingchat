import { Loader2 } from "lucide-react";
import { useSearchStore } from "../store/useSearchStore";

interface SearchContainerProps {
  query: string;
}

const SearchContainer = ({ query }: SearchContainerProps) => {
  const { searchLoading, searchResult, createChatWithUser } = useSearchStore();

  const hasQuery = query.trim().length > 0;
  const foundUsers = searchResult?.users ?? [];
  const notFound = searchResult?.notFound;

  return (
    <div className="flex-1 overflow-y-auto px-1">
      {searchLoading && (
        <div className="p-6 flex items-center justify-center gap-2 text-sm text-base-content/60">
          <Loader2 className="w-4 h-4 animate-spin" />
          Searching...
        </div>
      )}

      {!searchLoading && hasQuery && (notFound || foundUsers.length === 0) && (
        <div className="p-6 text-center text-sm text-base-content/60">
          No users found
        </div>
      )}

      {!searchLoading && foundUsers.length > 0 && (
        <div className="space-y-0.5">
          {foundUsers.map((u) => (
            <button
              key={u._id}
              type="button"
              onClick={() => void createChatWithUser(u.username)}
              className="w-full px-3 py-2.5 flex items-center gap-3 rounded-xl hover:bg-base-200 transition text-left"
            >
              <div className="w-[42px] h-[42px] rounded-full bg-base-300 text-base-content font-semibold text-sm flex items-center justify-center uppercase shrink-0">
                {u.username.charAt(0)}
              </div>

              <div className="flex flex-col flex-1 min-w-0">
                <h3 className="font-medium text-sm truncate">{u.username}</h3>
                <p className="text-xs text-base-content/55 truncate">
                  Click to start chat
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {!searchLoading && !hasQuery && (
        <div className="p-6 text-center text-sm text-base-content/55">
          Type a username to find someone
        </div>
      )}
    </div>
  );
};

export default SearchContainer;
