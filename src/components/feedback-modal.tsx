"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "./ui/dialog";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { useAuth } from "./auth-provider";
import { t } from "@/i18n/translate";

export function FeedbackModal({ open, onOpenChange }: { open: boolean, onOpenChange: (open: boolean) => void }) {
  const [category, setCategory] = useState("");
  const [details, setDetails] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { user } = useAuth();

  const handleSubmit = async () => {
    if (!category || !details || !user) return;
    
    setIsSubmitting(true);
    try {
      const submitFeedback = httpsCallable(functions, "submitFeedback");
      await submitFeedback({ category, details, userAgent: navigator.userAgent.slice(0, 500) });
      toast.success(t("feedback.thanks"));
      setCategory("");
      setDetails("");
      onOpenChange(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      console.error("Failed to submit feedback", error);
      toast.error(error?.code === "functions/resource-exhausted"
        ? t("feedback.tooMuch")
        : t("feedback.failed"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent sheet showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("nav.sendFeedback")}</DialogTitle>
        </DialogHeader>
        
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <label className="text-sm font-bold">{t("feedback.category")}</label>
            <Select value={category} onValueChange={v => v && setCategory(v)}
              items={{ "Bug Report": t("feedback.bug"), "Feature Request": t("feedback.feature"), "General Feedback": t("feedback.general") }}>
              <SelectTrigger>
                <SelectValue placeholder={t("feedback.pickCategory")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Bug Report">{t("feedback.bug")}</SelectItem>
                <SelectItem value="Feature Request">{t("feedback.feature")}</SelectItem>
                <SelectItem value="General Feedback">{t("feedback.general")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          
          <div className="space-y-2">
            <label className="text-sm font-bold">{t("feedback.details")}</label>
            <Textarea 
              placeholder={t("feedback.detailsPlaceholder")}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              className="min-h-[100px]"
            />
          </div>
        </div>

        <DialogFooter className="bg-transparent border-none">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            {t("common.cancel")}
          </Button>
          <Button onClick={handleSubmit} disabled={isSubmitting || !category || !details}>
            {isSubmitting ? t("feedback.sending") : t("nav.sendFeedback")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
