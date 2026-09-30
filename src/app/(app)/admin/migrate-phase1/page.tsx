"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { db } from "@/lib/firebase";
import { collection, getDocs, doc, writeBatch, setDoc, updateDoc, deleteField } from "firebase/firestore";
import { Button } from "@/components/ui/button";

export default function MigratePhase1Page() {
  const { user } = useAuth();
  const [log, setLog] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const appendLog = (msg: string) => {
    setLog((prev) => [...prev, `${new Date().toLocaleTimeString()} - ${msg}`]);
  };

  const handleMigrate = async () => {
    if (!user || user.role !== "SuperAdmin") {
      appendLog("Error: Unauthorized.");
      return;
    }

    setLoading(true);
    appendLog("Starting Phase 1 Migration...");

    try {
      // 1. Migrate Users
      appendLog("Fetching users...");
      const usersSnap = await getDocs(collection(db, "users"));
      let migratedUsers = 0;
      
      // Firestore batches can only have 500 ops. We'll do simple chunking if needed, 
      // but for a small dataset, sequential batches per user/project are fine.
      for (const userDoc of usersSnap.docs) {
        const data = userDoc.data();
        const uid = userDoc.id;
        
        const batch = writeBatch(db);
        
        // Split private data
        const privateRef = doc(db, "users", uid, "private", "account");
        batch.set(privateRef, {
          email: data.email || null,
          role: data.role || "Student",
          dailyAiTokens: data.dailyAiTokens ?? 20,
          lastTokenReset: data.lastTokenReset || null,
          notificationsEnabled: true
        }, { merge: true });

        // Remove private and array fields from main doc
        const publicRef = doc(db, "users", uid);
        batch.update(publicRef, {
          email: deleteField(),
          role: deleteField(),
          dailyAiTokens: deleteField(),
          lastTokenReset: deleteField(),
          joinedProjects: deleteField(),
          ledProjects: deleteField(),
          registeredEvents: deleteField(),
          savedReports: deleteField()
        });

        await batch.commit();
        migratedUsers++;
      }
      appendLog(`Successfully migrated ${migratedUsers} users.`);

      // 2. Migrate Projects
      appendLog("Fetching projects...");
      const projectsSnap = await getDocs(collection(db, "projects"));
      let migratedProjects = 0;

      for (const projectDoc of projectsSnap.docs) {
        const data = projectDoc.data();
        const pid = projectDoc.id;

        const batch = writeBatch(db);

        // Move adminPitch
        if (data.adminPitch) {
          const pitchRef = doc(db, "projects", pid, "private", "pitch");
          batch.set(pitchRef, {
            pitch: data.adminPitch,
            createdAt: data.createdAt
          });

          const projectRef = doc(db, "projects", pid);
          batch.update(projectRef, {
            adminPitch: deleteField()
          });
        }

        // Add userId to member docs (requires fetching them)
        const membersSnap = await getDocs(collection(db, "projects", pid, "members"));
        for (const memberDoc of membersSnap.docs) {
          if (!memberDoc.data().userId) {
            batch.update(memberDoc.ref, { userId: memberDoc.id });
          }
        }

        await batch.commit();
        migratedProjects++;
      }
      appendLog(`Successfully migrated ${migratedProjects} projects.`);

      // 3. Migrate Events
      appendLog("Fetching events...");
      const eventsSnap = await getDocs(collection(db, "events"));
      let migratedEvents = 0;

      for (const eventDoc of eventsSnap.docs) {
        const eid = eventDoc.id;
        const attendeesSnap = await getDocs(collection(db, "events", eid, "attendees"));
        
        if (!attendeesSnap.empty) {
          const batch = writeBatch(db);
          for (const attendeeDoc of attendeesSnap.docs) {
            if (!attendeeDoc.data().userId) {
              batch.update(attendeeDoc.ref, { userId: attendeeDoc.id });
            }
          }
          await batch.commit();
        }
        migratedEvents++;
      }
      appendLog(`Successfully migrated attendees for ${migratedEvents} events.`);
      
      appendLog("Migration Complete!");
    } catch (e: any) {
      appendLog(`ERROR: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  if (!user || user.role !== "SuperAdmin") {
    return <div className="p-12">Unauthorized</div>;
  }

  return (
    <div className="p-8 max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold mb-4">Phase 1 Migration</h1>
      <p className="mb-6 text-muted-foreground">
        Splits user documents into public/private, secures project pitches, and seeds userId into members/attendees subcollections for cross-collection queries.
      </p>
      <Button onClick={handleMigrate} disabled={loading}>
        {loading ? "Migrating..." : "Run Migration"}
      </Button>

      <div className="mt-8 bg-black text-green-400 font-mono text-sm p-4 rounded h-64 overflow-y-auto">
        {log.map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </div>
    </div>
  );
}
