"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { SearchSelect } from "@/components/search-select";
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
import { t } from "@/i18n/translate";
import { ClubTypePicker, JoinSettings, type ClubType, type JoinPolicy } from "@/components/club-settings";

export default function CreateProjectPage() {
  const { user } = useAuth();
  const router = useRouter();

  const [socialLinks, setSocialLinks] = useState([""]);
  const [name, setName] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [adminPitch, setAdminPitch] = useState("");
  const [clubType, setClubType] = useState<ClubType>("group");
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>("approve");
  const [joinQuestions, setJoinQuestions] = useState<string[]>([]);
  const [branch, setBranch] = useState<string>(user?.userData?.branch || "");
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
      toast.error(t("eventForm.signIn"));
      return;
    }
    
    if (!category) {
      toast.error(t("eventForm.chooseCategory"));
      document.getElementById("project-category")?.focus();
      return;
    }
    if (!toPlainText(description)) {
      toast.error(t("projectForm.addDescription"));
      return;
    }

    setLoading(true);
    try {
      const res = await startProject(user.uid, {
        name,
        category,
        description,
        adminPitch: clubType === "official" ? adminPitch : "",
        logoUrl,
        coverImageUrl,
        socialLinks: socialLinks.filter(l => l.trim() !== ""),
        clubType, branch, joinPolicy,
        joinQuestions: joinQuestions.map((q) => q.trim()).filter(Boolean),
      });
      toast.success(res.live ? t("clubs.groupLive") : t("projectForm.submitted"));
      router.push(res.live ? `/clubs/${res.projectId}` : "/clubs");
    } catch (error) {
      console.error(error);
      toast.error(errorText(error, t("projectForm.failed")));
    } finally {
      setLoading(false);
    }
  };

  return (
    // A form: centered on the page
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href="/clubs" label={t("nav.projects")} />
      <PageHeader title={t("projects.start")} description={t("projectForm.intro")} />

      <form onSubmit={handleSubmit} className="space-y-8">
        <section className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight">{t("clubs.typeLabel")}</h2>
          <ClubTypePicker value={clubType} onChange={setClubType} />
        </section>

        {/* Section 1: Basic Info */}
        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">{t("eventForm.basics")}</h2>
          
          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("projectForm.name")} *</label>
              <Input 
                required 
                value={name} 
                onChange={e => setName(e.target.value)} 
                placeholder={t("projectForm.namePlaceholder")} 
              />
            </div>

            <div>
              <label htmlFor="project-category" className="mb-2 block text-sm font-semibold">{t("eventForm.category")} *</label>
              <SearchSelect id="project-category" value={category} onChange={setCategory}
                options={settings.projectCategories} placeholder={t("eventForm.categoryPlaceholder")} />
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold">{t("projectForm.logo")}</label>
              <div className="w-32 h-32">
                <ImageUpload 
                  value={logoUrl} 
                  onChange={setLogoUrl} 
                  aspectRatio="1:1"
                  maxSizeMB={2}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{t("projectForm.logoHint")}</p>
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold">{t("projectForm.cover")}</label>
              <ImageUpload value={coverImageUrl} onChange={setCoverImageUrl} aspectRatio="16:9" />
              <p className="mt-2 text-xs text-muted-foreground">{t("projectForm.coverHint")}</p>
            </div>
          </div>
        </section>

        {/* Section 2: Details */}
        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">{t("projectForm.details")}</h2>
          
          <div>
            <label className="mb-2 block text-sm font-semibold">{t("eventForm.description")} *</label>
            <RichTextEditor 
              value={description}
              onChange={setDescription}
              placeholder={t("projectForm.descriptionPlaceholder")}
              label={t("eventForm.description")}
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold">{t("projectForm.links")}</label>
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
                      aria-label={t("manage.removeLink")}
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
                <Plus data-icon="inline-start" /> {t("projectForm.addLink")}
              </Button>
            </div>
          </div>
        </section>

        <section className="space-y-5 border-t border-border pt-8">
          <h2 className="text-lg font-bold tracking-tight">{t("clubs.joining")}</h2>
          <JoinSettings policy={joinPolicy} questions={joinQuestions} branch={branch}
            onPolicy={setJoinPolicy} onQuestions={setJoinQuestions} onBranch={setBranch} />
        </section>

        {/* Section 3: Admin Pitch (official clubs only) */}
        {clubType === "official" && <section className="space-y-5 border-t border-border pt-8">
          <div>
            <h2 className="text-lg font-bold tracking-tight">{t("projectForm.pitch")} *</h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">
              {t("projectForm.pitchHint")}
            </p>
            <Textarea 
              required 
              value={adminPitch}
              onChange={e => setAdminPitch(e.target.value)}
              placeholder={t("projectForm.pitchPlaceholder")} 
              className="min-h-[120px] resize-none"
            />
          </div>
        </section>}

        {/* Actions: stick to the bottom of the content column, above the mobile tab bar */}
        <div className="sticky bottom-above-nav z-20 flex justify-end gap-2 rounded-2xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur-sm md:bottom-4">
          <Link href="/clubs" className={buttonVariants({ variant: "ghost" })}>{t("common.cancel")}</Link>
          <Button disabled={loading} loading={loading} type="submit">
            {loading ? t("projectForm.submitting") : clubType === "group" ? t("clubs.createGroup") : t("eventForm.submit")}
          </Button>
        </div>
      </form>
    </div>
  );
}
