"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { db } from "@/lib/firebase";
import { collection, getDocs, doc, writeBatch, deleteField } from "firebase/firestore";
import { Button } from "@/components/ui/button";

export default function MigratePhase4Page() {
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
    appendLog("Starting V2 Migration...");

    try {
      // 1. Posts
      appendLog("Migrating posts...");
      const postsSnap = await getDocs(collection(db, "posts"));
      let migratedPosts = 0;
      
      for (const postDoc of postsSnap.docs) {
        const data = postDoc.data();
        const pid = postDoc.id;
        
        const batch = writeBatch(db);
        const postRef = doc(db, "posts", pid);
        
        const updateData: any = {
            commentCount: 0,
            trendingScore: 0,
            isDeleted: false,
            isQuarantined: false
        };

        if (data.postType === "Collab") {
            updateData.collabStatus = data.collabStatus || "Open";
            updateData.applicantCount = data.applicantCount || 0;
        }

        if (data.mediaUrl && !data.media) {
            updateData.media = [{ url: data.mediaUrl, aspectRatio: "1:1" }];
            updateData.mediaUrl = deleteField();
        }

        if (data.voters) {
            for (const [uid, vote] of Object.entries(data.voters)) {
                batch.set(doc(db, `posts/${pid}/votes`, uid), { value: vote, timestamp: new Date() });
            }
            updateData.voters = deleteField();
        }

        batch.update(postRef, updateData);
        await batch.commit();
        migratedPosts++;
      }
      appendLog(`Successfully migrated ${migratedPosts} posts.`);

      // 2. Comments
      appendLog("Migrating comments...");
      let migratedComments = 0;
      for (const postDoc of postsSnap.docs) {
          const commentsSnap = await getDocs(collection(db, `posts/${postDoc.id}/comments`));
          for (const cDoc of commentsSnap.docs) {
              const cData = cDoc.data();
              const batch = writeBatch(db);
              
              const updateData: any = { isDeleted: false };
              if (cData.voters) {
                  for (const [uid, vote] of Object.entries(cData.voters)) {
                      batch.set(doc(db, `posts/${postDoc.id}/comments/${cDoc.id}/votes`, uid), { value: vote, timestamp: new Date() });
                  }
                  updateData.voters = deleteField();
              }
              
              batch.update(cDoc.ref, updateData);
              await batch.commit();
              migratedComments++;
          }
      }
      appendLog(`Successfully migrated ${migratedComments} comments.`);

      // 3. Events
      appendLog("Migrating events...");
      const eventsSnap = await getDocs(collection(db, "events"));
      let migratedEvents = 0;

      for (const eventDoc of eventsSnap.docs) {
        const data = eventDoc.data();
        const batch = writeBatch(db);
        
        const updateData: any = {
            waitlistCount: 0,
            checkedInCount: 0,
            attendeePreview: []
        };
        
        if (data.registeredAttendees !== undefined) {
            updateData.registeredCount = data.registeredAttendees;
            updateData.registeredAttendees = deleteField();
        }
        
        batch.update(eventDoc.ref, updateData);
        await batch.commit();
        migratedEvents++;
      }
      appendLog(`Successfully migrated ${migratedEvents} events.`);

      // 4. Projects
      appendLog("Migrating projects...");
      const projectsSnap = await getDocs(collection(db, "projects"));
      let migratedProjects = 0;

      for (const projectDoc of projectsSnap.docs) {
        const batch = writeBatch(db);
        batch.update(projectDoc.ref, {
            leaderCount: 1,
            memberCount: 1,
            archivedAt: null,
            archivedBy: null
        });
        await batch.commit();
        migratedProjects++;
      }
      appendLog(`Successfully migrated ${migratedProjects} projects.`);
      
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
      <h1 className="text-2xl font-bold mb-4">Phase 4 Migration (V2)</h1>
      <p className="mb-6 text-muted-foreground">
        Backfills missing fields for posts, events, and projects, migrates voters maps to subcollections, and formats media arrays.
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
