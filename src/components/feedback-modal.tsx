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
      toast.success("Thanks for your feedback!");
      setCategory("");
      setDetails("");
      onOpenChange(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      console.error("Failed to submit feedback", error);
      toast.error(error?.code === "functions/resource-exhausted"
        ? "You've sent a lot of feedback today. Try again tomorrow."
        : "Failed to submit feedback.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Help us improve SUper!</DialogTitle>
        </DialogHeader>
        
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <label className="text-sm font-bold">Category</label>
            <Select value={category} onValueChange={v => v && setCategory(v)}>
              <SelectTrigger>
                <SelectValue placeholder="Select a category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Bug Report">Bug Report</SelectItem>
                <SelectItem value="Feature Request">Feature Request</SelectItem>
                <SelectItem value="General Feedback">General Feedback</SelectItem>
              </SelectContent>
            </Select>
          </div>
          
          <div className="space-y-2">
            <label className="text-sm font-bold">The Details</label>
            <Textarea 
              placeholder="What's on your mind? If reporting a bug, tell us how to reproduce it."
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              className="min-h-[100px]"
            />
          </div>
        </div>

        <DialogFooter className="bg-transparent border-none">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isSubmitting || !category || !details} className="bg-primary text-primary-foreground btn-spring">
            {isSubmitting ? "Submitting..." : "Submit Feedback"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
