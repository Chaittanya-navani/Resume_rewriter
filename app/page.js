"use client";

import { useState } from "react";
import Login from "@/components/LoginComponents";
import { FileText, Check, ArrowRight } from "lucide-react";

export default function ResumeRewritePage() {
  const [isHovered, setIsHovered] = useState(false);
  

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-slate-100 py-12">
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        {/* Hero Section */}
        <section className="text-center mb-12">
       
          
          <h1 className="text-4xl md:text-5xl font-bold mb-4 bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-indigo-600">
            Resume Enhancement
          </h1>
          
          <p className="text-slate-600 text-lg max-w-2xl mx-auto mb-8">
            Transform your resume with AI assistance to highlight your skills and
            experience effectively for today&#39;s competitive job market.
          </p>

        </section>
        
        {/* Card Container */}
        <div className="bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden">
          <div className="grid md:grid-cols-5">
            {/* Left Section - Image */}
            <div className="md:col-span-2 bg-gradient-to-br from-blue-500 to-indigo-600 p-8 flex items-center justify-center">
              <div className="text-white max-w-sm">
                <p className="text-blue-50 mb-6">Our AI-powered tool helps you stand out with a professionally crafted resume tailored to your target roles.</p>
                <div className="flex items-center text-sm">
                  <span className="font-medium">Get started now</span>
                  <ArrowRight className="h-4 w-4 ml-2" />
                </div>
              </div>
            </div>
            
            {/* Right Section - Login */}
            <div className="md:col-span-3 p-8">
              <div 
                className="rounded-xl transition-all duration-300"
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
                style={{
                  boxShadow: isHovered ? '0 8px 30px rgba(0, 0, 0, 0.12)' : '0 4px 12px rgba(0, 0, 0, 0.05)'
                }}
              >
                <Login />
              </div>
            </div>
          </div>
        </div>
        

      </div>
    </div>
  );
}