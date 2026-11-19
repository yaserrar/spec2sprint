'use client';

import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ProjectForm } from '~/components/projects/project-form';
import { ConfirmButton } from '~/components/shared/confirm-button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { useDeleteProject, useUpdateProject } from '~/hooks/data';
import type { ProjectDto } from '~/types';

export function EditProjectDialog({ project, open, onOpenChange }: { project: ProjectDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  const update = useUpdateProject(project.id);
  const remove = useDeleteProject();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="window rounded-2xl! sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit the project</DialogTitle>
          <DialogDescription>Roles you remove stay on the items that use them until you reassign those.</DialogDescription>
        </DialogHeader>
        {open ? (
          <ProjectForm
            project={project}
            submitLabel="Save changes"
            pending={update.isPending}
            onSubmit={async (values) => {
              await update.mutateAsync(values);
              toast.success('Project saved');
              onOpenChange(false);
            }}
          />
        ) : null}
        <div className="flex items-center justify-between gap-3 border-t pt-4">
          <p className="text-[13px] text-muted-foreground">Deleting removes the specs, the backlog and the plan.</p>
          <ConfirmButton
            label="Delete project"
            title={`Delete ${project.name}?`}
            description="The uploaded PDFs, requirements, backlog and plan are deleted from this machine. This can’t be undone."
            confirmLabel="Delete project"
            pending={remove.isPending}
            onConfirm={async () => {
              await remove.mutateAsync(project.id);
              toast.success('Project deleted');
              router.push('/');
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
