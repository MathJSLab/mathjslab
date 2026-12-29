import test from 'node:test';
import { runWorkspaceCase, workspaceCases } from './linear-workspace-validation';

for (const item of workspaceCases) {
    test(item.name, async () => {
        await runWorkspaceCase(item);
    });
}
