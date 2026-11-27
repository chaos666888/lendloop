"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  Edit3,
  Plus,
  RotateCcw,
  Shield,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useEnvConfigured } from "./providers";
import {
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  extractErrorMessage,
  formatAutomationLabel,
  formatCategory,
  formatCondition,
  formatRelativeTime,
  type ToolCategory,
  type ToolCondition,
} from "@/lib/format";

type TabKey = "browse" | "listings" | "incoming" | "requests" | "admin";

function StatusBadge({ status, overdue }: { status: string; overdue?: boolean }) {
  if (overdue) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-900">
        <AlertTriangle className="h-3 w-3" />
        Overdue
      </span>
    );
  }
  const styles: Record<string, string> = {
    pending: "bg-amber-50 text-amber-800 border border-amber-200",
    approved: "bg-emerald-50 text-emerald-800 border border-emerald-200",
    declined: "bg-zinc-100 text-zinc-600 border border-zinc-200",
    returned: "bg-sky-50 text-sky-800 border border-sky-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${styles[status] ?? "bg-zinc-100 text-zinc-700"}`}
    >
      {status}
    </span>
  );
}

function PublicToolBoard() {
  const tools = useQuery(api.tools.listPublicAvailable);

  return (
    <section className="space-y-6">
      <div className="rounded-xl border border-zinc-200 bg-white p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold tracking-wider text-emerald-800 uppercase">
              Neighborhood Tool Library
            </p>
            <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Borrow what you need. Lend what you don&apos;t.
            </h2>
            <p className="text-sm text-zinc-600">
              Currently available tools in the neighborhood. Neighbor identities, descriptions, and
              loan schedules are kept private until you sign in.
            </p>
          </div>
          <SignInButton mode="modal">
            <button
              type="button"
              className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[#1f6f54] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#185842]"
            >
              Sign in to lend or borrow
            </button>
          </SignInButton>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white p-6 shadow-xs">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-zinc-900">Available now</h3>
          <span className="text-xs text-zinc-500">Read-only public view (name & category only)</span>
        </div>

        {tools === undefined ? (
          <p className="py-6 text-sm text-zinc-500">Loading available tools...</p>
        ) : tools.length === 0 ? (
          <p className="py-6 text-sm text-zinc-500">
            No tools are currently listed as available. Sign in to add the first listing.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {tools.map((tool) => (
              <li key={tool._id} className="flex items-center justify-between py-3">
                <span className="font-medium text-zinc-900">{tool.name}</span>
                <span className="rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700">
                  {formatCategory(tool.category)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function AuthenticatedWorkspace() {
  const { isAuthenticated } = useConvexAuth();
  const currentUser = useQuery(api.users.getCurrentUser);
  const syncUser = useMutation(api.users.syncCurrentUser);
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    if (isAuthenticated && !synced) {
      void syncUser().then(() => setSynced(true));
    }
  }, [isAuthenticated, synced, syncUser]);

  const [activeTab, setActiveTab] = useState<TabKey>("browse");
  const [selectedCategory, setSelectedCategory] = useState<ToolCategory | "all">("all");
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Borrow modal state
  const [borrowingTool, setBorrowingTool] = useState<{ _id: Id<"tools">; name: string } | null>(
    null,
  );
  const [borrowStart, setBorrowStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [borrowEnd, setBorrowEnd] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [borrowNote, setBorrowNote] = useState("");

  // Create / edit listing form state
  const [editingToolId, setEditingToolId] = useState<Id<"tools"> | null>(null);
  const [toolName, setToolName] = useState("");
  const [toolCategory, setToolCategory] = useState<ToolCategory>("power_tools");
  const [toolCondition, setToolCondition] = useState<ToolCondition>("good");
  const [toolDesc, setToolDesc] = useState("");

  const ready = Boolean(currentUser);
  const tools = useQuery(
    api.tools.listAuthenticated,
    ready ? { category: selectedCategory === "all" ? undefined : selectedCategory } : "skip",
  );
  const myListings = useQuery(api.tools.listMyListings, ready ? {} : "skip");
  const myRequests = useQuery(api.loans.listMyRequests, ready ? {} : "skip");
  const incomingRequests = useQuery(api.loans.listIncomingRequests, ready ? {} : "skip");
  const adminOverview = useQuery(
    api.loans.listAllForAdmin,
    currentUser?.role === "admin" && activeTab === "admin" ? {} : "skip",
  );
  const adminLenders = useQuery(
    api.users.listLendersForAdmin,
    currentUser?.role === "admin" && activeTab === "admin" ? {} : "skip",
  );

  const createTool = useMutation(api.tools.create);
  const updateTool = useMutation(api.tools.update);
  const removeTool = useMutation(api.tools.remove);
  const requestBorrow = useMutation(api.loans.requestBorrow);
  const approveLoan = useMutation(api.loans.approve);
  const declineLoan = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const setTrustedLender = useMutation(api.users.setTrustedLender);

  const resetForm = () => {
    setEditingToolId(null);
    setToolName("");
    setToolCategory("power_tools");
    setToolCondition("good");
    setToolDesc("");
  };

  async function handleSaveTool(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      if (editingToolId) {
        await updateTool({
          toolId: editingToolId,
          name: toolName,
          category: toolCategory,
          condition: toolCondition,
          description: toolDesc,
        });
        setFeedback({ kind: "ok", text: "Tool listing updated." });
      } else {
        await createTool({
          name: toolName,
          category: toolCategory,
          condition: toolCondition,
          description: toolDesc,
        });
        setFeedback({ kind: "ok", text: "Tool listed for neighbors." });
      }
      resetForm();
    } catch (err) {
      setFeedback({ kind: "err", text: extractErrorMessage(err) });
    }
  }

  async function handleBorrowSubmit(e: FormEvent) {
    e.preventDefault();
    if (!borrowingTool) return;
    setFeedback(null);
    try {
      await requestBorrow({
        toolId: borrowingTool._id,
        startDate: borrowStart,
        endDate: borrowEnd,
        note: borrowNote || undefined,
      });
      setFeedback({ kind: "ok", text: `Borrow request sent for "${borrowingTool.name}".` });
      setBorrowingTool(null);
      setBorrowNote("");
      setActiveTab("requests");
    } catch (err) {
      setFeedback({ kind: "err", text: extractErrorMessage(err) });
    }
  }

  async function runAction(fn: () => Promise<unknown>, okText: string) {
    setFeedback(null);
    try {
      await fn();
      setFeedback({ kind: "ok", text: okText });
    } catch (err) {
      setFeedback({ kind: "err", text: extractErrorMessage(err) });
    }
  }

  if (!currentUser) {
    return (
      <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-600">
        Syncing your neighbor profile...
      </div>
    );
  }

  const tabs: { key: TabKey; label: string; count?: number }[] = [
    { key: "browse", label: "Browse tools", count: tools?.length },
    { key: "listings", label: "My listings", count: myListings?.length },
    { key: "incoming", label: "Incoming requests", count: incomingRequests?.length },
    { key: "requests", label: "My requests", count: myRequests?.length },
    ...(currentUser.role === "admin" ? [{ key: "admin" as const, label: "Admin" }] : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-5 py-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm font-medium text-zinc-900">
            Signed in as {currentUser.displayName}
          </span>
          {currentUser.role === "admin" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs font-medium text-white">
              <Shield className="h-3 w-3" />
              Admin
            </span>
          )}
          {currentUser.trustedLender && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-900">
              <ShieldCheck className="h-3 w-3" />
              Trusted Lender
            </span>
          )}
        </div>

        <nav className="flex flex-wrap gap-1.5" aria-label="Workspace views">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setFeedback(null);
                setActiveTab(tab.key);
              }}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                activeTab === tab.key
                  ? "bg-[#1f6f54] text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              }`}
            >
              {tab.label}
              {tab.count !== undefined ? ` (${tab.count})` : ""}
            </button>
          ))}
        </nav>
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between rounded-lg border px-4 py-3 text-sm ${
            feedback.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="cursor-pointer text-xs underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {activeTab === "browse" && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-zinc-900">All neighborhood tools</h2>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="category-filter" className="text-xs font-medium text-zinc-600">
                Category
              </label>
              <select
                id="category-filter"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value as ToolCategory | "all")}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-900"
              >
                <option value="all">All categories</option>
                {TOOL_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {tools === undefined ? (
            <p className="text-sm text-zinc-500">Loading tools...</p>
          ) : tools.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
              No tools match this filter yet.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {tools.map((tool) => (
                <article
                  key={tool._id}
                  className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5 shadow-xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-semibold text-zinc-900">{tool.name}</h3>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          tool.available
                            ? "bg-emerald-50 text-emerald-800"
                            : "bg-zinc-100 text-zinc-600"
                        }`}
                      >
                        {tool.available ? "Available" : "On loan"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span className="rounded bg-zinc-100 px-2 py-0.5 text-zinc-700">
                        {formatCategory(tool.category)}
                      </span>
                      <span>Condition: {formatCondition(tool.condition)}</span>
                    </div>
                    <p className="text-sm text-zinc-600">{tool.description}</p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-zinc-100 pt-3">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-600">
                      <span>Owner: {tool.ownerDisplayName}</span>
                      {tool.ownerTrustedLender && (
                        <span
                          title="Trusted Lender"
                          className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          Trusted
                        </span>
                      )}
                    </div>
                    {!tool.isOwner && (
                      <button
                        type="button"
                        disabled={!tool.available}
                        onClick={() => setBorrowingTool({ _id: tool._id, name: tool.name })}
                        className="cursor-pointer rounded-lg bg-[#1f6f54] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#185842] disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-500"
                      >
                        Request borrow
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "listings" && (
        <section className="grid gap-6 lg:grid-cols-5">
          <form
            onSubmit={handleSaveTool}
            className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-xs lg:col-span-2"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-900">
                {editingToolId ? "Edit listing" : "List a tool"}
              </h2>
              {editingToolId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="cursor-pointer text-xs text-zinc-500 underline"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div>
              <label htmlFor="tool-name" className="mb-1 block text-xs font-medium text-zinc-700">
                Tool name
              </label>
              <input
                id="tool-name"
                required
                maxLength={80}
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                placeholder="e.g. Makita 18V Cordless Drill"
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="tool-category"
                  className="mb-1 block text-xs font-medium text-zinc-700"
                >
                  Category
                </label>
                <select
                  id="tool-category"
                  value={toolCategory}
                  onChange={(e) => setToolCategory(e.target.value as ToolCategory)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm"
                >
                  {TOOL_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="tool-condition"
                  className="mb-1 block text-xs font-medium text-zinc-700"
                >
                  Condition
                </label>
                <select
                  id="tool-condition"
                  value={toolCondition}
                  onChange={(e) => setToolCondition(e.target.value as ToolCondition)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm"
                >
                  {TOOL_CONDITIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="tool-desc" className="mb-1 block text-xs font-medium text-zinc-700">
                Short description
              </label>
              <textarea
                id="tool-desc"
                required
                rows={3}
                maxLength={500}
                value={toolDesc}
                onChange={(e) => setToolDesc(e.target.value)}
                placeholder="Includes 2 batteries and charger. Porch pickup evenings."
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#1f6f54] px-4 py-2 text-sm font-medium text-white hover:bg-[#185842]"
            >
              <Plus className="h-4 w-4" />
              {editingToolId ? "Save changes" : "Publish listing"}
            </button>
          </form>

          <div className="space-y-3 lg:col-span-3">
            <h2 className="text-base font-semibold text-zinc-900">Your listed tools</h2>
            {myListings === undefined ? (
              <p className="text-sm text-zinc-500">Loading your listings...</p>
            ) : myListings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
                You haven&apos;t listed any tools yet.
              </div>
            ) : (
              myListings.map((tool) => (
                <div
                  key={tool._id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-zinc-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-zinc-900">{tool.name}</span>
                      <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700">
                        {formatCategory(tool.category)}
                      </span>
                      <span className="text-xs text-zinc-500">
                        {tool.available ? "Available" : "On loan"}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-zinc-600">{tool.description}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingToolId(tool._id);
                        setToolName(tool.name);
                        setToolCategory(tool.category);
                        setToolCondition(tool.condition);
                        setToolDesc(tool.description);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(() => removeTool({ toolId: tool._id }), "Listing removed.")
                      }
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {activeTab === "incoming" && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-zinc-900">Incoming borrow requests</h2>
          {incomingRequests === undefined ? (
            <p className="text-sm text-zinc-500">Loading incoming requests...</p>
          ) : incomingRequests.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
              No neighbors have requested your tools yet.
            </div>
          ) : (
            incomingRequests.map((loan) => {
              const autoLabel = formatAutomationLabel(loan);
              return (
                <div
                  key={loan._id}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-xs sm:flex-row sm:items-center"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-zinc-900">{loan.toolName}</span>
                      <StatusBadge status={loan.status} overdue={loan.isOverdue} />
                    </div>
                    <p className="text-sm text-zinc-600">
                      Borrower: <span className="font-medium">{loan.borrowerDisplayName}</span> ·{" "}
                      <Calendar className="mb-0.5 inline h-3.5 w-3.5 text-zinc-400" />{" "}
                      {loan.startDate} to {loan.endDate}
                    </p>
                    {loan.note && <p className="text-xs text-zinc-500">Note: {loan.note}</p>}
                    {autoLabel && (
                      <p className="flex items-center gap-1 text-xs text-emerald-800">
                        <Bell className="h-3 w-3" />
                        {autoLabel}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {loan.status === "pending" && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(() => approveLoan({ loanId: loan._id }), "Loan approved.")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#1f6f54] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#185842]"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(() => declineLoan({ loanId: loan._id }), "Request declined.")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                        >
                          <X className="h-3.5 w-3.5" />
                          Decline
                        </button>
                      </>
                    )}
                    {loan.status === "approved" && (
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(
                            () => markReturned({ loanId: loan._id }),
                            "Marked as returned.",
                          )
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-700 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Mark returned
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </section>
      )}

      {activeTab === "requests" && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-zinc-900">My borrow requests</h2>
          {myRequests === undefined ? (
            <p className="text-sm text-zinc-500">Loading your requests...</p>
          ) : myRequests.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
              You haven&apos;t requested any tools yet.
            </div>
          ) : (
            myRequests.map((loan) => {
              const autoLabel = formatAutomationLabel(loan);
              return (
                <div
                  key={loan._id}
                  className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-zinc-900">{loan.toolName}</span>
                      <StatusBadge status={loan.status} overdue={loan.isOverdue} />
                    </div>
                    <span className="text-xs text-zinc-500">
                      {loan.startDate} to {loan.endDate}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-zinc-600">
                    Lender: {loan.lenderDisplayName}
                    {loan.lenderTrusted ? " (Trusted Lender)" : ""}
                  </p>
                  {autoLabel && (
                    <p className="mt-2 flex items-center gap-1 text-xs text-emerald-800">
                      <Bell className="h-3 w-3" />
                      {autoLabel}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {activeTab === "admin" && currentUser.role === "admin" && (
        <section className="space-y-6">
          <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs">
            <h2 className="mb-3 text-base font-semibold text-zinc-900">
              Moderate listings (Admin)
            </h2>
            <div className="divide-y divide-zinc-100">
              {(tools ?? []).map((tool) => (
                <div key={tool._id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <span className="font-medium text-zinc-900">{tool.name}</span>{" "}
                    <span className="text-xs text-zinc-500">
                      by {tool.ownerDisplayName} · {formatCategory(tool.category)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => removeTool({ toolId: tool._id }),
                        `Admin removed "${tool.name}".`,
                      )
                    }
                    className="cursor-pointer rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    Remove listing
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs">
            <h2 className="mb-3 text-base font-semibold text-zinc-900">
              Lenders & Trusted Lender badges
            </h2>
            <div className="divide-y divide-zinc-100">
              {(adminLenders ?? []).map((lender) => (
                <div key={lender._id} className="flex items-center justify-between py-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-zinc-900">{lender.displayName}</span>
                    <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600">
                      {lender.role}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () =>
                          setTrustedLender({
                            userId: lender._id,
                            trusted: !lender.trustedLender,
                          }),
                        `${lender.displayName} trusted status updated.`,
                      )
                    }
                    className={`cursor-pointer rounded-lg px-3 py-1 text-xs font-medium ${
                      lender.trustedLender
                        ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-200"
                        : "border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
                    }`}
                  >
                    {lender.trustedLender ? "Revoke Trusted" : "Mark Trusted Lender"}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs">
            <h2 className="mb-3 text-base font-semibold text-zinc-900">All neighborhood loans</h2>
            <div className="divide-y divide-zinc-100">
              {(adminOverview?.loans ?? []).map((loan) => (
                <div key={loan._id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-zinc-900">{loan.toolName}</span>
                      <StatusBadge status={loan.status} overdue={loan.isOverdue} />
                    </div>
                    <span className="text-xs text-zinc-500">
                      {loan.startDate} → {loan.endDate}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-600">
                    {loan.borrowerDisplayName} borrowing from {loan.lenderDisplayName}
                    {loan.lastAutomationSummary ? ` · ${loan.lastAutomationSummary}` : ""}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs">
            <h2 className="mb-3 text-base font-semibold text-zinc-900">
              Recent automation & audit log
            </h2>
            <div className="space-y-2 text-xs text-zinc-600">
              {(adminOverview?.recentAutomationEvents ?? []).map((evt) => (
                <div
                  key={evt._id}
                  className="flex items-center justify-between rounded bg-zinc-50 px-3 py-2"
                >
                  <span>
                    <strong className="uppercase">{evt.status}</strong> [{evt.workflow}]{" "}
                    {evt.summary}
                  </span>
                  <span className="text-zinc-400">{formatRelativeTime(evt.createdAt)}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {borrowingTool && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <form
            onSubmit={handleBorrowSubmit}
            className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-semibold text-zinc-900">
              Request &ldquo;{borrowingTool.name}&rdquo;
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="borrow-start"
                  className="mb-1 block text-xs font-medium text-zinc-700"
                >
                  Start date
                </label>
                <input
                  id="borrow-start"
                  type="date"
                  required
                  value={borrowStart}
                  onChange={(e) => setBorrowStart(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor="borrow-end"
                  className="mb-1 block text-xs font-medium text-zinc-700"
                >
                  Return date
                </label>
                <input
                  id="borrow-end"
                  type="date"
                  required
                  value={borrowEnd}
                  onChange={(e) => setBorrowEnd(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label htmlFor="borrow-note" className="mb-1 block text-xs font-medium text-zinc-700">
                Optional pickup note
              </label>
              <input
                id="borrow-note"
                maxLength={280}
                value={borrowNote}
                onChange={(e) => setBorrowNote(e.target.value)}
                placeholder="Can pick up Saturday morning and return Sunday evening."
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBorrowingTool(null)}
                className="cursor-pointer rounded-lg border border-zinc-300 px-4 py-2 text-sm text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-lg bg-[#1f6f54] px-4 py-2 text-sm font-medium text-white hover:bg-[#185842]"
              >
                Send request
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function LendLoopApp() {
  const envConfigured = useEnvConfigured();

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <header className="mb-8 flex items-center justify-between border-b border-zinc-200 pb-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1f6f54] text-white">
            <Wrench className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-zinc-900">LendLoop</h1>
            <p className="text-xs text-zinc-500">Borrow what you need. Lend what you don&apos;t.</p>
          </div>
        </div>
        {envConfigured && (
          <Show when="signed-in">
            <UserButton />
          </Show>
        )}
      </header>

      {!envConfigured ? (
        <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 shadow-xs">
          <h2 className="text-lg font-semibold text-zinc-900">
            Configure Clerk and Convex environment variables
          </h2>
          <p className="text-sm text-zinc-600">
            Copy <code className="rounded bg-zinc-100 px-1.5 py-0.5">.env.example</code> to{" "}
            <code className="rounded bg-zinc-100 px-1.5 py-0.5">.env.local</code> and set{" "}
            <code className="rounded bg-zinc-100 px-1.5 py-0.5">NEXT_PUBLIC_CONVEX_URL</code> and{" "}
            <code className="rounded bg-zinc-100 px-1.5 py-0.5">
              NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
            </code>{" "}
            to run the interactive board locally.
          </p>
        </section>
      ) : (
        <>
          <Show when="signed-out">
            <PublicToolBoard />
          </Show>
          <Show when="signed-in">
            <AuthenticatedWorkspace />
          </Show>
        </>
      )}
    </div>
  );
}
