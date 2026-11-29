import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Pencil, Plus, Trash2, User, Users, X } from 'lucide-react';
import type { UserProfile } from '../types/golf.ts';

interface UserSwitcherProps {
  users: UserProfile[];
  activeUser: UserProfile | null;
  onSelectUser: (userId: number) => void;
  onCreateUser: (name: string) => Promise<UserProfile>;
  onRenameUser: (id: number, name: string) => Promise<UserProfile>;
  onDeleteUser: (id: number) => Promise<void>;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function UserSwitcher({
  users,
  activeUser,
  onSelectUser,
  onCreateUser,
  onRenameUser,
  onDeleteUser,
}: UserSwitcherProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);
  const newInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const openManageModal = (focusAdd = false) => {
    setMenuOpen(false);
    setErrorMsg(null);
    setEditingId(null);
    setConfirmDeleteId(null);
    setManageOpen(true);
    if (focusAdd) {
      window.setTimeout(() => newInputRef.current?.focus(), 40);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setErrorMsg('Enter a name for the player profile.');
      return;
    }
    setErrorMsg(null);
    try {
      setBusy(true);
      await onCreateUser(trimmed);
      setNewName('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add user');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRename = async (id: number) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      setErrorMsg('User name cannot be empty.');
      return;
    }
    setErrorMsg(null);
    try {
      setBusy(true);
      await onRenameUser(id, trimmed);
      setEditingId(null);
      setEditingName('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to rename user');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async (id: number) => {
    setErrorMsg(null);
    try {
      setBusy(true);
      await onDeleteUser(id);
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete user');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label="Switch user profile"
          className="min-h-[40px] max-w-[180px] sm:max-w-[210px] px-3 py-2 inline-flex items-center gap-2 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] hover:border-[#F5C451]/50 rounded-lg transition-colors cursor-pointer"
        >
          <span className="w-5 h-5 rounded-full bg-[#F5C451]/15 border border-[#F5C451]/50 text-[#F5C451] text-[10px] font-bold inline-flex items-center justify-center shrink-0">
            {activeUser ? getInitials(activeUser.name) : <User className="w-3 h-3" />}
          </span>
          <span className="truncate">{activeUser ? activeUser.name : 'Select User'}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#8DA398] shrink-0 transition-transform ${
              menuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="absolute right-0 mt-2 w-64 rounded-xl bg-[#0D281E] border border-[#1F4A38] shadow-2xl overflow-hidden z-40"
          >
            <div className="px-3.5 py-2.5 border-b border-[#1F4A38] flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8DA398]">
                Switch Player
              </span>
              <span className="text-[11px] text-[#8DA398]">
                {users.length} {users.length === 1 ? 'profile' : 'profiles'}
              </span>
            </div>

            <div className="max-h-64 overflow-y-auto py-1">
              {users.map((u) => {
                const isSelected = activeUser?.id === u.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isSelected}
                    onClick={() => {
                      onSelectUser(u.id);
                      setMenuOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#163F2F] text-[#F5C451]'
                        : 'text-[#E6ECE9] hover:bg-[#123528]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-full text-[10px] font-bold inline-flex items-center justify-center shrink-0 border ${
                          isSelected
                            ? 'bg-[#F5C451] text-[#081C15] border-[#F5C451]'
                            : 'bg-[#081C15] text-[#B4C4BC] border-[#1F4A38]'
                        }`}
                      >
                        {getInitials(u.name)}
                      </span>
                      <div className="min-w-0">
                        <span className="block text-xs font-semibold truncate">{u.name}</span>
                        <span className="block text-[11px] text-[#8DA398] font-mono tabular-nums">
                          {u.roundCount} {u.roundCount === 1 ? 'round' : 'rounds'}
                        </span>
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-[#F5C451] shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="border-t border-[#1F4A38] p-1.5 bg-[#081C15]/60 space-y-1">
              <button
                type="button"
                onClick={() => openManageModal(true)}
                className="w-full px-3 py-2 rounded-lg text-xs font-medium text-[#F5C451] hover:bg-[#123528] inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Player
              </button>
              <button
                type="button"
                onClick={() => openManageModal(false)}
                className="w-full px-3 py-2 rounded-lg text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] hover:bg-[#123528] inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
                Manage Profiles
              </button>
            </div>
          </div>
        )}
      </div>

      {manageOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => {
            if (!busy) setManageOpen(false);
          }}
        >
          <div
            className="bg-[#0D281E] border border-[#1F4A38] rounded-xl max-w-md w-full shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#1F4A38] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#F5C451]">Player Profiles</h2>
                <p className="text-xs text-[#B4C4BC] mt-0.5">
                  Switch profiles anytime without logging in. Courses are shared by everyone.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setManageOpen(false)}
                aria-label="Close player profiles"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#B4C4BC] hover:text-[#F5C451] hover:bg-[#163F2F] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {errorMsg && (
                <div className="px-3 py-2 text-xs text-[#FCA5A5] bg-[#7F1D1D]/40 border border-[#F87171]/40 rounded-lg">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleAddUser} className="flex items-center gap-2">
                <input
                  ref={newInputRef}
                  type="text"
                  maxLength={60}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="New player name (e.g. Alex)"
                  className="flex-1 h-10 px-3 text-sm bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/40"
                />
                <button
                  type="submit"
                  disabled={busy || !newName.trim()}
                  className="h-10 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  Add
                </button>
              </form>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                {users.map((u) => {
                  const isSelected = activeUser?.id === u.id;
                  const isEditing = editingId === u.id;
                  const isConfirmingDelete = confirmDeleteId === u.id;

                  return (
                    <div
                      key={u.id}
                      className={`p-3 rounded-lg border transition-colors ${
                        isSelected
                          ? 'bg-[#123528] border-[#F5C451]/50'
                          : 'bg-[#081C15] border-[#1F4A38]'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            maxLength={60}
                            autoFocus
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveRename(u.id);
                              } else if (e.key === 'Escape') {
                                setEditingId(null);
                                setEditingName('');
                              }
                            }}
                            className="flex-1 h-9 px-2.5 text-xs bg-[#0D281E] border border-[#F5C451]/60 rounded-lg text-[#E6ECE9] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveRename(u.id)}
                            className="h-9 px-3 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingId(null);
                              setEditingName('');
                            }}
                            className="h-9 px-2.5 text-xs text-[#B4C4BC] hover:text-[#E6ECE9] rounded-lg cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : isConfirmingDelete ? (
                        <div className="space-y-2">
                          <p className="text-xs text-[#FCA5A5]">
                            Delete <span className="font-semibold text-[#E6ECE9]">{u.name}</span>
                            {u.roundCount > 0
                              ? ` and ${u.roundCount} logged round${u.roundCount === 1 ? '' : 's'}? Shared courses will stay intact.`
                              : '?'}
                          </p>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-3 py-1.5 text-xs font-medium text-[#E6ECE9] bg-[#123528] border border-[#1F4A38] rounded-lg cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmDelete(u.id)}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#EF4444] rounded-lg cursor-pointer disabled:opacity-50"
                            >
                              {busy ? 'Deleting...' : 'Delete Profile'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectUser(u.id);
                              setManageOpen(false);
                            }}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <span
                              className={`w-7 h-7 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 border ${
                                isSelected
                                  ? 'bg-[#F5C451] text-[#081C15] border-[#F5C451]'
                                  : 'bg-[#0D281E] text-[#B4C4BC] border-[#1F4A38]'
                              }`}
                            >
                              {getInitials(u.name)}
                            </span>
                            <div className="min-w-0">
                              <span className="block text-sm font-semibold text-[#E6ECE9] truncate">
                                {u.name}
                                {isSelected && (
                                  <span className="ml-2 text-[10px] font-medium text-[#F5C451] uppercase tracking-wider">
                                    Active
                                  </span>
                                )}
                              </span>
                              <span className="block text-[11px] text-[#8DA398] font-mono tabular-nums">
                                {u.roundCount} {u.roundCount === 1 ? 'round' : 'rounds'}
                              </span>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setEditingId(u.id);
                                setEditingName(u.name);
                              }}
                              aria-label={`Rename ${u.name}`}
                              title="Rename profile"
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#B4C4BC] hover:text-[#F5C451] hover:bg-[#163F2F] transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy || users.length <= 1}
                              onClick={() => {
                                setEditingId(null);
                                setConfirmDeleteId(u.id);
                              }}
                              aria-label={`Delete ${u.name}`}
                              title={
                                users.length <= 1
                                  ? 'At least one profile is required'
                                  : `Delete ${u.name}`
                              }
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#8DA398] hover:text-[#FCA5A5] hover:bg-[#7F1D1D]/40 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="text-[11px] text-[#8DA398]">
                Each player keeps their own rounds, handicap index, net scores, and analytics while sharing the same course &amp; tee box library.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
