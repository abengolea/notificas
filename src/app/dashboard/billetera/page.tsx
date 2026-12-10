'use client';

import WalletClient from '@/components/dashboard/wallet-client';
import { DashboardShell } from '@/components/dashboard/dashboard-shell';
import { normalizeEnviosDisponibles } from '@/lib/envios';
import { mockUser } from '@/lib/mock-data';
import { getPlans } from '@/lib/plans';
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged, type User as FirebaseAuthUser } from 'firebase/auth';
import { collection, query, where, onSnapshot, doc } from 'firebase/firestore';
import { useState, useEffect } from 'react';
import type { User as AppUser, Plan, Transaccion } from '@/lib/types';

// Adaptar Firebase Auth user al tipo de la app
function mapAuthUserToAppUser(u: FirebaseAuthUser | null): AppUser | null {
  if (!u) return null;
  return {
    uid: u.uid,
    email: u.email || '',
    tipo: 'individual',
    estado: 'activo',
    perfil: {
      nombre: u.displayName || u.email || 'Usuario',
      verificado: true,
    },
    createdAt: new Date(),
    lastLogin: new Date(),
    avatarUrl: u.photoURL || undefined,
    creditos: 0, // Se cargará desde Firestore
  };
}

export default function BilleteraPage() {
    const [appUser, setAppUser] = useState<AppUser | null>(null);
    const [planes, setPlanes] = useState<Plan[]>([]);
    const [transactions, setTransactions] = useState<Transaccion[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const unsub = onAuthStateChanged(auth, (u) => setAppUser(mapAuthUserToAppUser(u)));
        return () => unsub();
    }, []);

    useEffect(() => {
        if (!appUser?.uid) return;

        // Cargar planes
        getPlans().then(setPlanes);

        const userRef = doc(db, 'users', appUser.uid);
        const unsubUser = onSnapshot(
            userRef,
            (userSnap) => {
                if (userSnap.exists()) {
                    const userData = userSnap.data();
                    setAppUser((prev) =>
                        prev
                            ? {
                                  ...prev,
                                  creditos: normalizeEnviosDisponibles(userData.creditos),
                                  perfil: {
                                      ...prev.perfil,
                                      nombre:
                                          userData.perfil?.nombre || prev.perfil.nombre,
                                      telefono: userData.perfil?.telefono,
                                      cuit: userData.perfil?.cuit,
                                      verificado: userData.perfil?.verificado || false,
                                  },
                              }
                            : prev
                    );
                }
            },
            (error) => {
                console.error('Error en snapshot de usuario:', error);
            }
        );

        // Cargar transacciones del usuario
        const transactionsRef = collection(db, 'user_transactions');
        const q = query(
            transactionsRef,
            where('userId', '==', appUser.uid)
        );

        const unsubTx = onSnapshot(q, (snap) => {
            const userTransactions: Transaccion[] = snap.docs.map(txDoc => ({
                id: txDoc.id,
                ...txDoc.data(),
                fecha: txDoc.data().fecha?.toDate() || new Date()
            } as Transaccion));
            
            // Ordenar localmente por fecha
            userTransactions.sort((a, b) => b.fecha.getTime() - a.fecha.getTime());
            
            setTransactions(userTransactions);
            setLoading(false);
        }, (error) => {
            console.error('Error cargando transacciones:', error);
            setTransactions([]);
            setLoading(false);
        });

        return () => {
            unsubTx();
            unsubUser();
        };
    }, [appUser?.uid]);

    const inner = loading ? (
        <div className="flex min-h-[40vh] items-center justify-center">
            <div className="text-center">
                <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-b-2 border-primary"></div>
                <p>Cargando billetera...</p>
            </div>
        </div>
    ) : (
        <WalletClient
            user={appUser || mockUser}
            transactions={transactions}
            planes={planes}
        />
    );

    return (
        <DashboardShell
            headerTitle="Billetera"
            folderNavMode="route"
            syncAuthFromParent
            parentAppUser={appUser}
        >
            {inner}
        </DashboardShell>
    );
}
