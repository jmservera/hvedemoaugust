import { joinSession, createCanvas, CanvasError } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { WorkspaceStore, completeJob } from "./workspace.mjs";
import { startServer } from "./server.mjs";

const servers = new Map();
const stores = new Map();
const [declaration] = manifest.canvases;

function workspaceStore(ctx) {
    const root = ctx.session.workspacePath;
    if (!root) throw new CanvasError("workspace_storage_unavailable", "Copilot session artifact storage is unavailable.");
    if (!stores.has(root)) stores.set(root, new WorkspaceStore(root));
    return stores.get(root);
}

const actionHandlers = {
    get_workspace: (ctx) => workspaceStore(ctx).read(ctx.input.workspaceId),
    complete_job: async (ctx) => {
        const store = workspaceStore(ctx);
        try {
            return await store.update(ctx.input.workspaceId, (state) => completeJob(state, ctx.input));
        } catch (error) {
            throw new CanvasError("workspace_update_failed", error.message);
        }
    },
};

await joinSession({
    canvases: { definitions: [createCanvas({
        ...declaration,
        actions: declaration.actions.map((action) => ({ ...action, handler: actionHandlers[action.name] })),
        open: async (ctx) => {
            const store = workspaceStore(ctx);
            await store.read(ctx.input.workspaceId);
            let entry = servers.get(ctx.instanceId);
            if (entry && entry.workspaceId !== ctx.input.workspaceId) {
                throw new CanvasError("workspace_mismatch", "Open a new panel for a different workspace.");
            }
            if (!entry) {
                entry = await startServer({ store, session: ctx.session, workspaceId: ctx.input.workspaceId, instanceId: ctx.instanceId });
                servers.set(ctx.instanceId, entry);
            }
            return { title: "Product workspace", url: entry.url };
        },
        onClose: async (ctx) => {
            const entry = servers.get(ctx.instanceId);
            if (entry) {
                servers.delete(ctx.instanceId);
                entry.server.closeAllConnections();
                await new Promise((resolve) => entry.server.close(resolve));
            }
        },
    })] },
});
