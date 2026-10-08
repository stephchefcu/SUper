"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { startProject } from "@/lib/projects";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { ImageUpload } from "@/components/image-upload";
import { useSettings } from "@/lib/useSettings";
import { BackLink, PageHeader } from "@/components/page-header";
import { toPlainText } from "@/components/rich-text";
import { errorText } from "@/lib/errors";

export default function CreateProjectPage() {
  const { user } = useAuth();
  const router = useRouter();

  const [socialLinks, setSocialLinks] = useState([""]);
  const [name, setName] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [adminPitch, setAdminPitch] = useState("");
  const [loading, setLoading] = useState(false);
  const { settings } = useSettings();

  const handleAddLink = () => setSocialLinks([...socialLinks, ""]);
  const handleRemoveLink = (index: number) => {
    const newLinks = [...socialLinks];
    newLinks.splice(index, 1);
    setSocialLinks(newLinks);
  };
  const handleLinkChange = (index: number, val: string) => {
    const newLinks = [...socialLinks];
    newLinks[index] = val;
    setSocialLinks(newLinks);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error("Sign in first.");
      return;
    }
    
    if (!toPlainText(description)) {
      toast.error("Add a description: what the project is about and what you plan to do.");
      return;
    }

    setLoading(true);
    try {
      await startProject(user.uid, {
        name,
        category,
        description,
        adminPitch,
        logoUrl,
        socialLinks: socialLinks.filter(l => l.trim() !== "")
      });
      toast.success("Application submitted for Admin Approval!");
      router.push("/projects");
    } catch (error) {
      console.error(error);
      toast.error(errorText(error, "Couldn't submit the project. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href="/projects" label="Projects" />
      <PageHeader title="Start a project" description="Launch your initiative. The SUper team reviews it before it goes live." />

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Section 1: Basic Info */}
        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">Basic information</h2>
          
          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">Project name *</label>
              <Input 
                required 
                value={name} 
                onChange={e => setName(e.target.value)} 
                placeholder="e.g. Robotics Club" 
              />
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold">Category *</label>
              <Select required value={category} onValueChange={val => setCategory(val || "")}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a category" />
                </SelectTrigger>
                <SelectContent>
                  {settings.projectCategories.map(cat => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold">Project logo</label>
              <div className="w-32 h-32">
                <ImageUpload 
                  value={logoUrl} 
                  onChange={setLogoUrl} 
                  aspectRatio="1:1"
                  maxSizeMB={2}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">A square image, up to 2 MB. Without one, the first letter of the name is shown on the category&apos;s color.</p>
            </div>
          </div>
        </section>

        {/* Section 2: Details */}
        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">Project details</h2>
          
          <div>
            <label className="mb-2 block text-sm font-semibold">Description *</label>
            <RichTextEditor 
              value={description}
              onChange={setDescription}
              placeholder="What is this project about? What are your goals?" 
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold">Social links</label>
            <div className="space-y-3">
              {socialLinks.map((link, idx) => (
                <div key={idx} className="flex gap-2">
                  <Input 
                    value={link}
                    onChange={e => handleLinkChange(idx, e.target.value)}
                    placeholder="https://instagram.com/..." 
                  />
                  {socialLinks.length > 1 && (
                    <Button 
                      type="button" 
                      variant="outline" 
                      size="icon" 
                      onClick={() => handleRemoveLink(idx)}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              <Button 
                type="button" 
                variant="ghost" 
                onClick={handleAddLink}
                className="-ml-2 text-primary hover:text-primary"
              >
                <Plus data-icon="inline-start" /> Add another link
              </Button>
            </div>
          </div>
        </section>

        {/* Section 3: Admin Pitch */}
        <section className="space-y-5 border-t border-border pt-8">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Pitch to the admins *</h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">
              Only the SUper admins see this. Tell them why this project should be approved.
            </p>
            <Textarea 
              required 
              value={adminPitch}
              onChange={e => setAdminPitch(e.target.value)}
              placeholder="How does this benefit the student body? Are you replacing an inactive club?" 
              className="min-h-[120px] resize-none"
            />
          </div>
        </section>

        {/* Actions: stick to the bottom of the content column, above the mobile tab bar */}
        <div className="sticky bottom-20 z-20 flex justify-end gap-2 rounded-2xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur-sm md:bottom-4">
          <Link href="/projects" className={buttonVariants({ variant: "ghost" })}>Cancel</Link>
          <Button disabled={loading} loading={loading} type="submit">
            {loading ? "Submitting…" : "Submit for review"}
          </Button>
        </div>
      </form>
    </div>
  );
}
