"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/firebase";
import { collection, writeBatch, doc } from "firebase/firestore";
import { useAuth } from "@/components/auth-provider";

export default function AdminSeedPage() {
  const { user } = useAuth();
  const [log, setLog] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const addLog = (msg: string) => setLog(prev => [...prev, msg]);

  const handleSeed = async () => {
    if (!user || user.role !== "SuperAdmin") {
      toast.error("Unauthorized. Must be SuperAdmin.");
      return;
    }
    setLoading(true);
    addLog("Starting seed process...");

    try {
      // 1. Fetch JSON files
      addLog("Fetching activities_seed.json...");
      const actRes = await fetch("/seed_data/activities_seed.json");
      const activities = await actRes.json();
      
      addLog("Fetching universities_seed.json...");
      const uniRes = await fetch("/seed_data/universities_seed.json");
      const universities = await uniRes.json();

      addLog(`Loaded ${activities.length} activities and ${universities.length} universities.`);

      // 2. Batch write Activities
      // Firestore batches have a limit of 500 operations per batch
      addLog("Writing activities to Firestore (in batches of 400)...");
      let batch = writeBatch(db);
      let count = 0;
      
      for (const act of activities) {
        const ref = doc(collection(db, "taxonomy_activities"));
        batch.set(ref, act);
        count++;
        if (count % 400 === 0) {
          await batch.commit();
          addLog(`Committed ${count} activities...`);
          batch = writeBatch(db);
        }
      }
      if (count % 400 !== 0) {
        await batch.commit();
        addLog(`Committed ${count} total activities.`);
      }

      // 3. Batch write Universities
      addLog("Writing universities to Firestore...");
      batch = writeBatch(db);
      count = 0;
      for (const uni of universities) {
        const ref = doc(collection(db, "taxonomy_universities"));
        batch.set(ref, uni);
        count++;
        if (count % 400 === 0) {
          await batch.commit();
          batch = writeBatch(db);
        }
      }
      if (count % 400 !== 0) {
        await batch.commit();
      }
      addLog(`Committed ${count} total universities.`);
      addLog("✅ Seeding Complete!");

    } catch (e: unknown) {
      console.error(e);
      if (e instanceof Error) addLog(`Error: ${e.message}`);
      else addLog("Unknown error occurred");
    } finally {
      setLoading(false);
    }
  };

  if (!user || user.role !== "SuperAdmin") {
    return <div className="text-center py-24 font-bold text-destructive">Unauthorized: SuperAdmin Only</div>;
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-24 p-6">
      <div className="bg-white rounded-3xl border border-border p-8">
        <h1 className="text-3xl font-black mb-4">Database Seeding Tool</h1>
        <p className="text-muted-foreground mb-8">
          This will read the JSON files from /public/seed_data and execute batch writes to your live Firestore database.
        </p>
        
        <Button 
          onClick={handleSeed} 
          disabled={loading}
          className="rounded-full h-12 px-8 font-bold bg-foreground text-background"
        >
          {loading ? "Seeding..." : "Execute Batch Ingestion"}
        </Button>

        <div className="mt-8 bg-secondary rounded-2xl p-4 font-mono text-xs overflow-y-auto h-64 flex flex-col gap-1">
          {log.length === 0 && <span className="text-muted-foreground">Log output will appear here...</span>}
          {log.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      </div>
    </div>
  );
}
