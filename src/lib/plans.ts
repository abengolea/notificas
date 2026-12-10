import { db } from './firebase';
import { collection, doc, setDoc } from 'firebase/firestore';
import {
  defaultPlans,
  ensurePack2Plan,
  type CatalogPlan,
} from './plan-catalog';

export type { CatalogPlan };
export type Plan = CatalogPlan;
export {
  PACK2_PLAN_ID,
  defaultPlans,
  buildPack2Plan,
  ensurePack2Plan,
  findListedPlan,
  recommendedPlanIdForNeed,
  unitPriceFromPlans,
} from './plan-catalog';

// Función para inicializar los planes en Firestore
export async function initializePlans() {
  try {
    const plansRef = collection(db, 'plans');
    
    for (const plan of defaultPlans) {
      const planDoc = doc(plansRef, plan.id);
      await setDoc(planDoc, {
        ...plan,
        createdAt: new Date(),
        updatedAt: new Date()
      });
    }
    
    console.log('✅ Planes inicializados en Firestore');
  } catch (error) {
    console.error('❌ Error inicializando planes:', error);
    throw error;
  }
}

// Función para obtener planes desde Firestore
export async function getPlans(): Promise<Plan[]> {
  try {
    const { collection: col, getDocs, query, where } = await import('firebase/firestore');
    const plansRef = col(db, 'plans');
    const q = query(
      plansRef,
      where('activo', '==', true)
    );
    
    const querySnapshot = await getDocs(q);
    const plans: Plan[] = [];
    
    querySnapshot.forEach((docSnap) => {
      plans.push({ id: docSnap.id, ...docSnap.data() } as Plan);
    });
    
    return ensurePack2Plan(plans.length ? plans : defaultPlans);
  } catch (error) {
    console.error('❌ Error obteniendo planes:', error);
    return ensurePack2Plan(defaultPlans);
  }
}
