"use client";

import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { startProject } from "@/lib/projects";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { ImageUpload } from "@/components/image-upload";
import { useSettings } from "@/lib/useSettings";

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
      toast.success("You must be logged in to create a project.");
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
      toast.error("Failed to submit project.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto pb-24">
      {/* Header */}
      <div className="mb-8">
        <Link href="/projects">
          <Button variant="ghost" className="mb-4 -ml-4 text-muted-foreground btn-spring">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Projects
          </Button>
        </Link>
        <h1 className="text-4xl font-black tracking-tight">Start a New Project</h1>
        <p className="text-muted-foreground mt-2">
          Launch your initiative. Once submitted, it will be reviewed by the SUper admins.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-12">
        {/* Section 1: Basic Info */}
        <section className="bg-white p-8 rounded-3xl border border-border space-y-6">
          <h2 className="text-xl font-bold border-b border-border pb-4">Basic Information</h2>
          
          <div className="space-y-4">
            <div>
              <label className="text-sm font-bold mb-2 block">Project Name *</label>
              <Input 
                required 
                value={name} 
                onChange={e => setName(e.target.value)} 
                placeholder="e.g. Robotics Club" 
                className="rounded-full h-12 px-6 bg-background" 
              />
            </div>

            <div>
              <label className="text-sm font-bold mb-2 block">Category *</label>
              <Select required value={category} onValueChange={val => setCategory(val || "")}>
                <SelectTrigger className="rounded-2xl h-12 px-6 bg-background">
                  <SelectValue placeholder="Select a category" />
                </SelectTrigger>
                <SelectContent>
                  {settings.projectCategories.map(cat => (
                    <SelectItem key={cat} value={cat.toLowerCase()}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="text-sm font-bold mb-2 block">Project Logo</label>
              <div className="w-32 h-32">
                <ImageUpload 
                  value={logoUrl} 
                  onChange={setLogoUrl} 
                  aspectRatio="1:1"
                  maxSizeMB={2}
                />
              </div>
              <p className="text-xs text-muted-foreground mt-2 px-2">
                Upload a circular logo for your project (Max 2MB).
              </p>
            </div>
          </div>
        </section>

        {/* Section 2: Details */}
        <section className="bg-white p-8 rounded-3xl border border-border space-y-6">
          <h2 className="text-xl font-bold border-b border-border pb-4">Project Details</h2>
          
          <div>
            <label className="text-sm font-bold mb-2 block">Description *</label>
            <RichTextEditor 
              value={description}
              onChange={setDescription}
              placeholder="What is this project about? What are your goals?" 
            />
          </div>

          <div>
            <label className="text-sm font-bold mb-2 block">Social Links</label>
            <div className="space-y-3">
              {socialLinks.map((link, idx) => (
                <div key={idx} className="flex gap-2">
                  <Input 
                    value={link}
                    onChange={e => handleLinkChange(idx, e.target.value)}
                    placeholder="https://instagram.com/..." 
                    className="rounded-full h-12 px-6 bg-background"
                  />
                  {socialLinks.length > 1 && (
                    <Button 
                      type="button" 
                      variant="outline" 
                      size="icon" 
                      onClick={() => handleRemoveLink(idx)}
                      className="rounded-full h-12 w-12 shrink-0 border-border text-muted-foreground hover:text-destructive"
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
                className="rounded-2xl font-bold text-primary hover:bg-primary/10 mt-2 btn-spring"
              >
                <Plus className="mr-2 h-4 w-4" /> Add another link
              </Button>
            </div>
          </div>
        </section>

        {/* Section 3: Admin Pitch */}
        <section className="bg-white p-8 rounded-3xl border border-border space-y-6 relative overflow-hidden">
          {/* Decorative accent */}
          <div className="absolute top-0 left-0 w-1 h-full bg-primary" />
          
          <div>
            <h2 className="text-xl font-bold mb-2">The Admin Pitch (Private) *</h2>
            <p className="text-sm text-muted-foreground mb-4">
              This will only be seen by the SUper admins. Explain why this project should be approved.
            </p>
            <Textarea 
              required 
              value={adminPitch}
              onChange={e => setAdminPitch(e.target.value)}
              placeholder="How does this benefit the student body? Are you replacing an inactive club?" 
              className="min-h-[120px] rounded-2xl p-4 bg-background resize-none"
            />
          </div>
        </section>

        {/* Sticky Footer Controls */}
        <div className="fixed bottom-0 left-0 md:left-64 right-0 p-4 bg-white border-t border-border flex justify-end gap-4 z-10">
          <Link href="/projects">
            <Button type="button" variant="outline" className="rounded-2xl h-12 px-8 font-bold btn-spring">
              Cancel
            </Button>
          </Link>
          <Button disabled={loading} type="submit" className="rounded-2xl h-12 px-8 font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring">
            {loading ? "Submitting..." : "Submit Application"}
          </Button>
        </div>
      </form>
    </div>
  );
}
