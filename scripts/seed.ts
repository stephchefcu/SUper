import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as fs from 'fs';
import * as path from 'path';

// Note: Ensure you set the GOOGLE_APPLICATION_CREDENTIALS environment variable
// pointing to your service account key file before running this script.

initializeApp();
const db = getFirestore();

async function seedData() {
  const activitiesSeedPath = 'C:/Users/Asus ExpertBook/Desktop/HERE/Projects/SUper/seed_data/activities_seed.json';
  const universitiesSeedPath = 'C:/Users/Asus ExpertBook/Desktop/HERE/Projects/SUper/seed_data/universities_seed.json';

  try {
    console.log('Reading seed data...');
    const activitiesRaw = fs.readFileSync(activitiesSeedPath, 'utf-8');
    const universitiesRaw = fs.readFileSync(universitiesSeedPath, 'utf-8');
    
    const activities = JSON.parse(activitiesRaw);
    const universities = JSON.parse(universitiesRaw);

    console.log(`Found ${activities.length} activities and ${universities.length} universities. Seeding with Batched Writes...`);

    // Batched write for activities (categories/projects)
    let batch = db.batch();
    let count = 0;
    
    for (const activity of activities) {
      const docRef = db.collection('taxonomy_activities').doc();
      batch.set(docRef, activity);
      count++;
      
      if (count === 500) {
        await batch.commit();
        batch = db.batch();
        count = 0;
      }
    }
    if (count > 0) {
      await batch.commit();
    }
    console.log('Successfully seeded activities.');

    // Batched write for universities
    batch = db.batch();
    count = 0;
    
    for (const uni of universities) {
      const docRef = db.collection('taxonomy_universities').doc();
      batch.set(docRef, uni);
      count++;
      
      if (count === 500) {
        await batch.commit();
        batch = db.batch();
        count = 0;
      }
    }
    if (count > 0) {
      await batch.commit();
    }
    console.log('Successfully seeded universities.');
    console.log('Seed process completed successfully.');

  } catch (error) {
    console.error('Error during seeding:', error);
  }
}

seedData();
