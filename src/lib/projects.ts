import { functions } from './firebase';
import { httpsCallable } from 'firebase/functions';

export async function startProject(userId: string, projectData: {
  name: string;
  description: string;
  category: string;
  logoUrl?: string;
  socialLinks?: string[];
  adminPitch: string;
}) {
  // The submitProject callable writes the Project (Pending), its first Leader and the
  // private Admin Pitch in ONE server-side batched write, so the project is never orphaned.
  const submitProject = httpsCallable<typeof projectData, { projectId: string }>(functions, 'submitProject');
  const result = await submitProject({
    name: projectData.name,
    description: projectData.description,
    category: projectData.category,
    logoUrl: projectData.logoUrl || '',
    socialLinks: projectData.socialLinks || [],
    adminPitch: projectData.adminPitch,
  });
  return result.data.projectId;
}
