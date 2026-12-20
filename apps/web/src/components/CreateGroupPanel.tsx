import { useEffect, useState, useMemo } from "react";
import { ArrowLeft, Check, Loader2, Search, Users, X } from "lucide-react";
import { useSearchStore } from "../store/useSearchStore";

interface CreateGroupPanelProps {
  onClose: () => void;
}

const CreateGroupPanel = ({ onClose }: CreateGroupPanelProps) => {
  const { allUsers, usersLoading, fetchAllUsers, createGroupChat, isCreatingGroup } =
    useSearchStore();

  const [groupName, setGroupName] = useState("");
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    void fetchAllUsers();
  }, [fetchAllUsers]);

  const filteredUsers = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return allUsers;
    return allUsers.filter((u) => u.username.toLowerCase().includes(q));
  }, [allUsers, filterQuery]);

  const selectedUsers = useMemo(
    () => allUsers.filter((u) => selectedIds.includes(u._id)),
    [allUsers, selectedIds]
  );

  const toggleUser = (userId: string) => {
    setSelectedIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await createGroupChat(groupName, selectedIds);
    if (ok) {
      setGroupName("");
      setFilterQuery("");
      setSelectedIds([]);
      onClose();
    }
  };

  const canCreate = groupName.trim().length > 0 && selectedIds.length > 0 && !isCreatingGroup;

  return (
    <form onSubmit={handleCreate} className="flex flex-col flex-1 min-h-0">
      {/* Subheader */}
      <div className="px-3 py-2 border-b border-base-300 flex items-center gap-2">
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg hover:bg-base-200 transition"
          aria-label="Back to chats"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex items-center gap-1.5">
          <Users className="w-4 h-4 text-primary" />
          <span className="text-sm font-semibold">New Group</span>
        </div>
      </div>

      {/* Group name & filter */}
      <div className="p-3 space-y-2 border-b border-base-300">
        <input
          type="text"
          placeholder="Group name..."
          maxLength={100}
          value={groupName}
          onChange={(e) => setGroupName(e.target.value)}
          className="w-full h-9 px-3 bg-base-200 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
          autoFocus
        />

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-base-content/40" />
          <input
            type="text"
            placeholder="Filter users..."
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            className="w-full h-9 pl-9 pr-8 bg-base-200 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {filterQuery && (
            <button
              type="button"
              onClick={() => setFilterQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full hover:bg-base-300"
              aria-label="Clear filter"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Selected member chips */}
        {selectedUsers.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1 max-h-20 overflow-y-auto">
            {selectedUsers.map((u) => (
              <span
                key={u._id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/15 text-primary text-xs font-medium"
              >
                {u.username}
                <button
                  type="button"
                  onClick={() => toggleUser(u._id)}
                  className="hover:bg-primary/20 rounded-full p-0.5"
                  aria-label={`Remove ${u.username}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* All users preview list */}
      <div className="px-3 pt-2 pb-1 flex items-center justify-between text-xs text-base-content/60">
        <span>All Users ({filteredUsers.length})</span>
        <span>{selectedIds.length} selected</span>
      </div>

      <div className="flex-1 overflow-y-auto px-1 pb-2">
        {usersLoading && allUsers.length === 0 ? (
          <div className="p-6 flex items-center justify-center gap-2 text-sm text-base-content/60">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading users...
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-6 text-center text-sm text-base-content/60">
            No users found
          </div>
        ) : (
          filteredUsers.map((u) => {
            const isSelected = selectedIds.includes(u._id);
            return (
              <button
                key={u._id}
                type="button"
                onClick={() => toggleUser(u._id)}
                className={`w-full px-3 py-2.5 flex items-center gap-3 rounded-lg transition text-left ${
                  isSelected ? "bg-primary/10" : "hover:bg-base-200"
                }`}
              >
                <div className="w-9 h-9 rounded-full bg-base-300 text-base-content font-semibold text-sm flex items-center justify-center uppercase flex-shrink-0">
                  {u.username.charAt(0)}
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{u.username}</p>
                </div>

                <div
                  className={`w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 transition ${
                    isSelected
                      ? "bg-primary border-primary text-primary-content"
                      : "border-base-300 bg-base-100"
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5" />}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Submit */}
      <div className="p-3 border-t border-base-300">
        <button
          type="submit"
          disabled={!canCreate}
          className="btn btn-primary btn-sm w-full"
        >
          {isCreatingGroup ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Creating...
            </>
          ) : (
            `Create Group${selectedIds.length > 0 ? ` (${selectedIds.length + 1})` : ""}`
          )}
        </button>
      </div>
    </form>
  );
};

export default CreateGroupPanel;
